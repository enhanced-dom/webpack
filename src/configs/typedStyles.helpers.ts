import path from 'path'

const escapeRegex = (text: string) => text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')

// One regex for all sources: an asset is ignored only when its name mentions none of them.
// (one regex per source would ignore everything as soon as there are two sources)
export const unrelatedAssetsRegex = (filePaths: string[]) =>
  new RegExp(`^(?!.*(?:${filePaths.map((filePath) => escapeRegex(path.basename(filePath))).join('|')})).*$`)
