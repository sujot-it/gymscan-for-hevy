// Names of the settings that are missing or unusable. Never their values.
export const missingSettings = () => [
  !process.env.HEVY_CLIENT_ID && 'HEVY_CLIENT_ID',
  !process.env.HEVY_CLIENT_SECRET && 'HEVY_CLIENT_SECRET',
  (process.env.SESSION_SECRET ?? '').length < 32 && 'SESSION_SECRET',
  !process.env.ANTHROPIC_API_KEY && 'ANTHROPIC_API_KEY',
].filter(Boolean);
