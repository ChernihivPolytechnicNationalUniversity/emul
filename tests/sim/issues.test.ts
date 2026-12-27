import { describe, expect, it } from "vitest"
import { reportBugUrl, requestPartUrl } from "@/lib/issues"

const parts = (url: string) => {
  const u = new URL(url)
  return { page: u.origin + u.pathname, title: u.searchParams.get("title"), body: u.searchParams.get("body") }
}
const page = "https://github.com/ChernihivPolytechnicNationalUniversity/emul/issues/new"

describe("prefilled GitHub issues", () => {
  it("asks for a missing part by the searched name", () => {
    expect(parts(requestPartUrl(" MQ-2 & co "))).toEqual({
      page,
      title: "Part request: MQ-2 & co",
      body: "**Part:** MQ-2 & co\n**Datasheet link:** \n**What it is for (lab, project):** \n",
    })
  })

  it("asks for a bug in three short lines, like a part request", () => {
    expect(parts(reportBugUrl("Network"))).toEqual({
      page,
      title: "[Network]: ",
      body: "**What happens:** \n**Expected:** \n**Steps, or a share link (File → Copy share link):** \n",
    })
  })
})
