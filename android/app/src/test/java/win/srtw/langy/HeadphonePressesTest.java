package win.srtw.langy;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.junit.Test;
import win.srtw.langy.HeadphonePresses.Action;

public class HeadphonePressesTest {
    @Test public void singleAndDoublePressesWaitForTheNextPress() {
        HeadphonePresses presses = new HeadphonePresses();
        List<Action> actions = new ArrayList<>();
        presses.press(0, actions::add);
        assertEquals(Collections.emptyList(), actions);
        assertEquals(Action.TOGGLE, presses.finish());

        presses.press(1000, actions::add);
        presses.press(1300, actions::add);
        assertEquals(Collections.emptyList(), actions);
        assertEquals(Action.FORWARD, presses.finish());
    }

    @Test public void triplePressOnlyRewinds() {
        HeadphonePresses presses = new HeadphonePresses();
        List<Action> actions = new ArrayList<>();
        presses.press(0, actions::add);
        presses.press(260, actions::add);
        presses.press(520, actions::add);
        assertEquals(Collections.singletonList(Action.REWIND), actions);
        assertNull(presses.finish());
    }

    @Test public void pausesBetweenPressesAndRecordingChangesBreakASequence() {
        HeadphonePresses presses = new HeadphonePresses();
        List<Action> actions = new ArrayList<>();
        presses.press(0, actions::add);
        presses.press(HeadphonePresses.GAP_MS + 1, actions::add);
        assertEquals(Collections.singletonList(Action.TOGGLE), actions);
        presses.clear();
        assertNull(presses.finish());
    }
}
