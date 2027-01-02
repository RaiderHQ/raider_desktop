// Stops a release whose version doesn't look like v4.0.0 or v4.0.0-rc.1.
// The version comes in as the VERSION value, never as part of a command.
const version = process.env.VERSION ?? ''

if (!/^v\d+\.\d+\.\d+(-rc\.\d+)?$/.test(version)) {
  console.error(
    `"${JSON.stringify(version).slice(1, -1).slice(0, 60)}" isn't a release version. ` +
      'Use the form v4.0.0 or v4.0.0-rc.1.'
  )
  process.exit(1)
}
