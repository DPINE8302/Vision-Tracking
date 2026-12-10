'use strict';

function setupVisionCamera({button, video, status, welcome, prepare, send, onStop}) {
    let stream = null;
    let starting = false;
    let token = 0;
    let frameId = 0;
    let pending = Promise.resolve();
    const update = (message) => {
        status.textContent = message;
        button.textContent = stream ? 'Stop camera' : 'Start camera';
        button.disabled = starting;
        if (welcome) welcome.hidden = Boolean(stream);
        button.setAttribute('aria-pressed', String(Boolean(stream)));
    };
    const stop = (message = 'Camera off. Start the camera or import a replay.') => {
        token++;
        cancelAnimationFrame(frameId);
        stream?.getTracks().forEach(track => track.stop());
        stream = null;
        starting = false;
        video.srcObject = null;
        onStop?.();
        update(message);
    };
    const step = (request) => {
        if (!stream || token !== request) return;
        pending = Promise.resolve().then(async () => {
            if (stream && token === request && video.readyState >= 2) await send();
        });
        pending.then(
            () => { if (stream && token === request) frameId = requestAnimationFrame(() => step(request)); },
            () => { if (token === request) stop('Tracking model failed to load. Check your connection and try again.'); }
        );
    };
    const start = async () => {
        if (starting || stream) return;
        if (!navigator.mediaDevices?.getUserMedia) {
            update('Camera access needs HTTPS and a supported browser. Replays still work.');
            return;
        }
        const request = ++token;
        starting = true;
        update('Waiting for camera permission…');
        try {
            prepare();
            const next = await navigator.mediaDevices.getUserMedia({
                audio: false, video: {facingMode: 'user', width: {ideal: 1280}, height: {ideal: 720}}
            });
            if (request !== token) {
                next.getTracks().forEach(track => track.stop());
                return;
            }
            stream = next;
            stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
                if (token === request) stop('Camera disconnected.');
            }, {once:true}));
            video.srcObject = next;
            video.muted = true;
            await video.play();
            await pending.catch(() => {});
            if (request !== token) return;
            starting = false;
            update('Scanning…');
            step(request);
        } catch (error) {
            if (request === token) stop(
                error.name === 'NotAllowedError' ? 'Camera permission denied. Allow it in your browser or open a replay.' :
                error.name === 'NotFoundError' ? 'No camera found. You can still open a replay.' :
                error.message === 'Tracking library unavailable' ? 'Tracking library unavailable. Check your connection.' :
                'Could not start the camera. Check browser permissions or try again.'
            );
        }
    };
    button.addEventListener('click', () => stream ? stop() : start());
    window.addEventListener('pagehide', () => stop(), {capture: true});
    update('Camera off. Start the camera or import a replay.');
    return {stop, active: () => Boolean(stream)};
}

const VISION_MAX_REPLAY_BYTES = 50 * 1024 * 1024;
const VISION_MAX_FRAMES = 1800;
function visionLandmarks(value, min, max) {
    if (!Array.isArray(value) || value.length < min || value.length > max ||
        !value.every(p => p && [p.x,p.y,p.z].every(n => Number.isFinite(n) && Math.abs(n) <= 10))) {
        throw new Error('Invalid landmarks');
    }
    return value.map(p => ({x:p.x,y:p.y,z:p.z,
        visibility: Number.isFinite(p.visibility) ? Math.max(0,Math.min(1,p.visibility)) : 0}));
}
function visionParseReplay(text, variant) {
    const data = JSON.parse(text);
    if (!Array.isArray(data) || !data.length || data.length > VISION_MAX_FRAMES) throw new Error('Invalid frames');
    return data.map(frame => {
        if (!frame || typeof frame !== 'object') throw new Error('Invalid frame');
        if (variant === 1) {
            if (!Array.isArray(frame.hands) || frame.hands.length > 2) throw new Error('Invalid hands');
            return {hands: frame.hands.map(h => ({
                landmarks: visionLandmarks(h.landmarks,21,21),
                metrics: {velocity: Number.isFinite(Number(h.metrics?.velocity)) ? Number(h.metrics.velocity).toFixed(2) : '—'}
            }))};
        }
        if (!['face','pose','lh','rh'].some(k => Object.hasOwn(frame,k))) throw new Error('Invalid frame format');
        return {
            face: frame.face == null ? null : visionLandmarks(frame.face,468,478),
            pose: frame.pose == null ? null : visionLandmarks(frame.pose,33,33),
            lh: frame.lh == null ? null : visionLandmarks(frame.lh,21,21),
            rh: frame.rh == null ? null : visionLandmarks(frame.rh,21,21)
        };
    });
}
