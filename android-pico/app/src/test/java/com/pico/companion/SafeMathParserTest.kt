package com.pico.companion

import com.pico.companion.execution.SafeMathParser
import org.junit.Assert.assertEquals
import org.junit.Test

class SafeMathParserTest {
    @Test
    fun evaluatesBasicAndParenthesizedExpressions() {
        assertEquals(14.0, SafeMathParser.evaluate("2 + 3 * 4"), 0.0001)
        assertEquals(20.0, SafeMathParser.evaluate("(2 + 3) * 4"), 0.0001)
        assertEquals(2.5, SafeMathParser.evaluate("5 / 2"), 0.0001)
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsDivisionByZero() {
        SafeMathParser.evaluate("10 / 0")
    }
}
