import path from 'path'
import { type PitchLoaderDefinitionFunction } from 'webpack'

import { RawCssExport, layerStylesheetCode } from './layer.helpers'
import { importStyleModule, typingsCode } from './styleLoaders.helpers'

interface IEmitStylesLoaderOptions {
  layer?: boolean
  rawCssExport?: RawCssExport
  pathPrefix?: string
}

// Library builds: writes a js module (+ its typings, + the layered css it imports) per stylesheet into the output,
// mirroring the source folder structure below `pathPrefix`. What the bundle itself gets doesn't matter here.
// Pitch only: a pitch resolving to nothing lets the chain continue.
// PitchLoaderDefinitionFunction's return type has no Promise<void>, hence the explicit `this` typing instead.
export async function pitch(this: ThisParameterType<PitchLoaderDefinitionFunction<IEmitStylesLoaderOptions>>, remainingRequest: string) {
  const { layer = false, rawCssExport = RawCssExport.ALWAYS, pathPrefix = path.join(process.cwd(), 'src') } = this.getOptions()
  const { content, values } = await importStyleModule(this, remainingRequest)
  const outputPath = (extension: string) => `${this.resourcePath}${extension}`.replace(pathPrefix, '')
  const layerCssPath = outputPath('.layer.css')

  const code = [
    // the css only needs to reach the consumer's css pipeline, the component adopts it through `stylesheet`
    ...(layer ? [`import './${path.basename(layerCssPath)}'`] : []),
    ...Object.entries(values).map(([exportName, exportValue]) => `export const ${exportName} = ${JSON.stringify(exportValue)}`),
    ...(layer ? layerStylesheetCode(content.toString(), rawCssExport) : []),
  ].join('\n')

  this.emitFile(outputPath('.js'), code)
  this.emitFile(outputPath('.d.ts'), typingsCode(Object.keys(values), layer, rawCssExport))
  if (layer) {
    this.emitFile(layerCssPath, content.toString())
  }
}
