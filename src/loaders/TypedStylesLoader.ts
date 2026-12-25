import path from 'path'
import { type PitchLoaderDefinitionFunction } from 'webpack'

import { type RawCssExport } from './layer.helpers'
import { importStyleModule, typingsCode } from './styleLoaders.helpers'

interface ITypedStylesLoaderOptions {
  layer?: boolean
  rawCssExport?: RawCssExport
}

// The compiler's outputFileSystem is only officially typed with async (callback) methods, but in
// practice it's either Node's real `fs` or a MemoryFS - both also expose these Sync equivalents.
// Same compromise @enhanced-dom/intl's webpack.plugin.ts makes for the same reason.
interface ISyncFileSystem {
  existsSync: (pathOfItem: string) => boolean
  readFileSync: (pathOfItem: string) => Buffer
  writeFileSync: (pathOfItem: string, contents: string) => void
  mkdirSync: (pathOfItem: string, options?: { recursive?: boolean }) => void
}

// Writes `<stylesheet>.d.ts` next to the source stylesheet (for the editor and tsc), describing its exports.
// Pitch only: it doesn't change the module, and a pitch resolving to nothing lets the chain continue.
// PitchLoaderDefinitionFunction's return type has no Promise<void>, hence the explicit `this` typing instead.
export async function pitch(this: ThisParameterType<PitchLoaderDefinitionFunction<ITypedStylesLoaderOptions>>, remainingRequest: string) {
  const { values } = await importStyleModule(this, remainingRequest)
  const { layer = false, rawCssExport } = this.getOptions()
  const code = typingsCode(Object.keys(values), layer, rawCssExport)
  const dtsPath = `${this.resourcePath}.d.ts`
  const outputFs = this._compiler!.outputFileSystem as unknown as ISyncFileSystem
  if (!outputFs.existsSync(path.dirname(dtsPath))) {
    outputFs.mkdirSync(path.dirname(dtsPath), { recursive: true })
  }
  // rewriting unchanged typings would retrigger watchers
  if (!outputFs.existsSync(dtsPath) || outputFs.readFileSync(dtsPath).toString() !== code) {
    outputFs.writeFileSync(dtsPath, code)
  }
}
