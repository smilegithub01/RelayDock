// Apply the same masking to history, previews and live replies before projection.
export function redactor(env: NodeJS.ProcessEnv) {
  const secrets = Object.entries(env).flatMap(([key, value]) =>
    value && /(?:^|_)(?:TOKEN|API_?KEY|SECRET|PASSWORD)$/i.test(key) ? [value] : [])
    .sort((a, b) => b.length - a.length)
  return (text: string) => {
    for (const secret of secrets) text = text.replaceAll(secret, '[redacted]')
    return text
      .replace(/\bBearer\s+[^\s"',]+/gi, 'Bearer [redacted]')
      .replace(/(\b(?:[\w-]*(?:token|api[_-]?key|secret|password)|authorization)["']?\s*[:=]\s*["']?)[^\s"',&;]+/gi, '$1[redacted]')
      .replace(/\b(?:sk-|gh[pousr]_|github_pat_|glpat-|AIza|xox[baprs]-)[\w-]{12,}/g, '[redacted]')
      .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[redacted]')
  }
}
