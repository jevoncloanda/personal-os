package com.jevon.personalos.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate
import java.time.LocalTime

class ScheduleTimeWheelTest {
    @Test
    fun parsesAndFormatsTwentyFourHourTimes() {
        assertEquals(LocalTime.of(7, 35), parseWheelTime("07:35"))
        assertEquals(LocalTime.of(7, 35), parseWheelTime("7:35"))
        assertEquals(LocalTime.of(0, 0), parseWheelTime("00:00"))
        assertEquals(LocalTime.of(23, 59), parseWheelTime("23:59"))
        assertNull(parseWheelTime(""))
        assertNull(parseWheelTime("24:00"))
        assertNull(parseWheelTime("12:60"))
        assertNull(parseWheelTime("735"))
        assertEquals("07:05", formatWheelTime(7, 5))
        assertEquals("23:59", formatWheelTime(23, 59))
    }

    @Test
    fun shiftsEventEndPreservingDurationOnlyWhenStartReachesOrPassesEnd() {
        val day = LocalDate.of(2026, 12, 15)

        // Start moved earlier: End stays untouched
        val earlier = shiftEventEndForNewStart(
            oldStartDate = day,
            oldStartTime = LocalTime.of(10, 0),
            oldEndDate = day,
            oldEndTime = LocalTime.of(11, 30),
            newStartDate = day,
            newStartTime = LocalTime.of(9, 0),
        )
        assertEquals(day to LocalTime.of(11, 30), earlier)

        // Start moved past End: preserves 90-minute duration
        val shifted = shiftEventEndForNewStart(
            oldStartDate = day,
            oldStartTime = LocalTime.of(10, 0),
            oldEndDate = day,
            oldEndTime = LocalTime.of(11, 30),
            newStartDate = day,
            newStartTime = LocalTime.of(19, 0),
        )
        assertEquals(day to LocalTime.of(20, 30), shifted)

        // Start moved late enough to cross midnight: rolls End date forward
        val midnight = shiftEventEndForNewStart(
            oldStartDate = day,
            oldStartTime = LocalTime.of(10, 0),
            oldEndDate = day,
            oldEndTime = LocalTime.of(11, 30),
            newStartDate = day,
            newStartTime = LocalTime.of(23, 15),
        )
        assertEquals(day.plusDays(1) to LocalTime.of(0, 45), midnight)

        // Invalid prior range falls back to 1-hour duration
        val fallback = shiftEventEndForNewStart(
            oldStartDate = day,
            oldStartTime = LocalTime.of(12, 0),
            oldEndDate = day,
            oldEndTime = LocalTime.of(11, 0),
            newStartDate = day,
            newStartTime = LocalTime.of(14, 0),
        )
        assertEquals(day to LocalTime.of(15, 0), fallback)
    }

    @Test
    fun findsShortestCyclicWheelPathAcrossWrapAroundBoundary() {
        // Hour wheel (24): 23 -> 00 is +1
        assertEquals(5016, nearestWheelIndex(5015, 0, 24))
        // Hour wheel (24): 00 -> 23 is -1
        assertEquals(5015, nearestWheelIndex(5016, 23, 24))
        // Minute wheel (60): 05 -> 58 is -7
        assertEquals(4978, nearestWheelIndex(4985, 58, 60))
    }
}
