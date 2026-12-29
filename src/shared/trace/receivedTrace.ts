import { foundText } from '../foundText'
import type { RaiderTraceIndex, SentTraceIndex, TraceErrorInfo } from '../types/raiderTrace'

const received = (error: TraceErrorInfo<string> | null): TraceErrorInfo | null =>
  error && { ...error, message: foundText(error.message) }

/** A trace as the window gets it from main, whose messages could hold a password */
export const receivedTrace = (index: SentTraceIndex): RaiderTraceIndex => ({
  ...index,
  test: { ...index.test, error: received(index.test.error) },
  steps: index.steps.map((step) => ({ ...step, error: received(step.error) }))
})
