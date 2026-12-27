const NEW_ISSUE = "https://github.com/ChernihivPolytechnicNationalUniversity/emul/issues/new"

function issueUrl(title: string, body: string): string {
  return `${NEW_ISSUE}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`
}

export function requestPartUrl(query: string): string {
  const part = query.trim()
  return issueUrl(`Part request: ${part}`, `**Part:** ${part}\n**Datasheet link:** \n**What it is for (lab, project):** \n`)
}

export function reportBugUrl(area: string): string {
  return issueUrl(`[${area}]: `, "**What happens:** \n**Expected:** \n**Steps, or a share link (File → Copy share link):** \n")
}
