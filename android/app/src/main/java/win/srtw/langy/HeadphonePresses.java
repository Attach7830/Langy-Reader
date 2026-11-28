package win.srtw.langy;

import java.util.function.Consumer;

final class HeadphonePresses {
    enum Action { TOGGLE, PLAY, PAUSE, FORWARD, REWIND }

    static final long GAP_MS = 350;
    private int count;
    private long lastPress;

    void press(long time, Consumer<Action> send) {
        // Use event timestamps as well as the timer in case the UI thread was busy.
        if (count > 0 && time - lastPress > GAP_MS) send.accept(finish());
        lastPress = time;
        if (++count == 3) send.accept(finish());
    }

    Action finish() {
        int presses = count;
        clear();
        switch (presses) {
            case 1: return Action.TOGGLE;
            case 2: return Action.FORWARD;
            case 3: return Action.REWIND;
            default: return null;
        }
    }

    boolean pending() { return count > 0; }
    void clear() { count = 0; }
}
