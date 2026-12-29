// Whether a phone is being recorded, for what must not happen meanwhile (runs, setting up
// Appium). On its own, so that those don't have to import the recorder.

let active = false

export const isPhoneRecording = (): boolean => active
export const setPhoneRecording = (value: boolean): void => {
  active = value
}
