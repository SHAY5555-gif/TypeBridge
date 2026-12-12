export function historyErrorMessage(error, fallback) {
  if (error?.status === 403) return 'אין הרשאה להקלטה הזאת.';
  switch (error?.message) {
    case 'UNAUTHORIZED':
    case 'SESSION_CHANGED': return 'החיבור השתנה. התחברו מחדש ונסו שוב.';
    case 'RECORDING_NOT_FOUND': return 'ההקלטה השמורה לא נמצאה.';
    case 'NO_PROVIDERS_CONFIGURED': return 'יש להגדיר ספק תמלול לפני שמנסים שוב.';
    case 'ALL_PROVIDERS_FAILED': return 'ספקי התמלול לא הצליחו לתמלל את ההקלטה.';
    case 'RETRY_NOT_CONFIRMED': return 'לא התקבל אישור לתמלול. רעננו את ההיסטוריה לפני ניסיון נוסף.';
    case 'HISTORY_RETRY_PENDING': return 'תמלול מחדש כבר מתבצע. המתינו לסיומו.';
    case 'SERVER_BUSY': return 'השרת עסוק. נסו שוב בעוד רגע.';
    default: return fallback;
  }
}

// One mounted audio element owns one download and its object URL.
export function attachHistoryAudio(audio, fetchBlob, onClose, onNeedsGesture) {
  const controller = new AbortController();
  let url;

  function release() {
    if (controller.signal.aborted) return;
    controller.abort();
    audio.removeEventListener('ended', ended);
    audio.removeEventListener('error', failed);
    if (url) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
    }
  }
  function finish(error) {
    if (controller.signal.aborted) return;
    release();
    onClose(error);
  }
  const ended = () => finish();
  const failed = () => finish(new Error('MEDIA_ERROR'));
  audio.addEventListener('ended', ended);
  audio.addEventListener('error', failed);

  async function start() {
    try {
      const blob = await fetchBlob(controller.signal);
      if (controller.signal.aborted) return;
      if (!blob.size || !blob.type.startsWith('audio/')) return failed();
      url = URL.createObjectURL(blob);
      audio.src = url;
      await audio.play();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (url && error?.name === 'NotAllowedError') onNeedsGesture();
      else finish(error);
    }
  }
  start();
  return release;
}
