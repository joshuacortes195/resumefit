// the browser only gets the variables it needs to start. the runner's own settings, the key above all, stay out of it
export function browserEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ["PATH", "HOME", "TMPDIR"]) {
    const value = source[name];
    if (value) env[name] = value;
  }
  return env;
}
