import { writeFileSync } from "node:fs"
import { docsDataSource, DOCS_DATA_PATH } from "./lib/docs-data"

writeFileSync(DOCS_DATA_PATH, await docsDataSource())
console.log(`wrote ${DOCS_DATA_PATH}`)
