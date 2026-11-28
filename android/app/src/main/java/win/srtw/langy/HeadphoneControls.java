package win.srtw.langy;

import android.content.Context;
import android.content.Intent;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import java.util.function.BiConsumer;
import org.json.JSONException;
import org.json.JSONObject;
import win.srtw.langy.HeadphonePresses.Action;

final class HeadphoneControls implements AutoCloseable {
    private static final String STATE_PREFIX = "media:state:";
    private static final long ACTIONS = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE
        | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_STOP
        | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS
        | PlaybackState.ACTION_FAST_FORWARD | PlaybackState.ACTION_REWIND;

    private final MediaSession session;
    private final BiConsumer<String, Action> send;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final HeadphonePresses presses = new HeadphonePresses();
    private final Runnable finishPresses = () -> dispatch(presses.finish());
    private String recording;
    private boolean hasPlayed;

    HeadphoneControls(Context context, BiConsumer<String, Action> send) {
        this.send = send;
        session = new MediaSession(context, "Langy audiobook");
        session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
        session.setMediaButtonReceiver(null);
        session.setCallback(new MediaSession.Callback() {
            @Override public boolean onMediaButtonEvent(Intent intent) {
                KeyEvent event = Build.VERSION.SDK_INT >= 33
                    ? intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent.class)
                    : intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                return handleKey(event) || super.onMediaButtonEvent(intent);
            }
            @Override public void onPlay() { transport(Action.PLAY); }
            @Override public void onPause() { transport(Action.PAUSE); }
            @Override public void onStop() { transport(Action.PAUSE); }
            @Override public void onSkipToNext() { transport(Action.FORWARD); }
            @Override public void onSkipToPrevious() { transport(Action.REWIND); }
            @Override public void onFastForward() { transport(Action.FORWARD); }
            @Override public void onRewind() { transport(Action.REWIND); }
        }, handler);
    }

    // A new book or recording must start a new press sequence.
    void update(String message) {
        if ("media:clear".equals(message)) { clear(); return; }
        if (message == null || !message.startsWith(STATE_PREFIX) || message.length() > 8000) return;
        try {
            JSONObject state = new JSONObject(message.substring(STATE_PREFIX.length()));
            String selected = state.getString("recording");
            boolean playing = state.getBoolean("playing");
            if (selected.isEmpty()) return;
            if (!selected.equals(recording)) {
                clear();
                recording = selected;
            }
            session.setMetadata(new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, state.optString("title", "Langy Reader"))
                .putString(MediaMetadata.METADATA_KEY_ARTIST, state.optString("author", ""))
                .build());
            session.setPlaybackState(new PlaybackState.Builder().setActions(ACTIONS)
                .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                    PlaybackState.PLAYBACK_POSITION_UNKNOWN, playing ? 1f : 0f).build());
            // Keep the session available to resume while paused, after it has
            // actually played audio. An unopened player should not claim keys.
            hasPlayed |= playing;
            session.setActive(hasPlayed);
        } catch (JSONException ignored) { /* Ignore incomplete player messages. */ }
    }

    boolean handleKey(KeyEvent event) {
        if (recording == null || event == null) return false;
        Action action;
        switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_HEADSETHOOK:
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: action = Action.TOGGLE; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY: action = Action.PLAY; break;
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_STOP: action = Action.PAUSE; break;
            case KeyEvent.KEYCODE_MEDIA_NEXT:
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: action = Action.FORWARD; break;
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
            case KeyEvent.KEYCODE_MEDIA_REWIND: action = Action.REWIND; break;
            default: return false;
        }
        if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
            if (action == Action.TOGGLE) {
                handler.removeCallbacks(finishPresses);
                presses.press(event.getEventTime(), this::dispatch);
                if (presses.pending()) handler.postDelayed(finishPresses, HeadphonePresses.GAP_MS);
            } else transport(action);
        }
        return true;
    }

    private void dispatch(Action action) {
        if (recording != null && action != null) send.accept(recording, action);
    }

    private void cancelPresses() {
        handler.removeCallbacks(finishPresses);
        presses.clear();
    }

    private void transport(Action action) {
        cancelPresses();
        dispatch(action);
    }

    void clear() {
        cancelPresses();
        if (recording == null) return;
        recording = null;
        hasPlayed = false;
        session.setActive(false);
        session.setMetadata(null);
        session.setPlaybackState(null);
    }

    @Override public void close() {
        clear();
        session.release();
    }
}
