// Run with Vite 6 installed. The generated page needs only a browser.
import { readFile, writeFile } from 'node:fs/promises'
import { realpathSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const here = fileURLToPath(import.meta.url)
const root = dirname(here)
const entry = join(root, 'app.mjs')

async function bundle(source) {
  const define = {'window.OFFLINE': 'true'}
  let vite
  try {
    vite = await import('vite')
  } catch (error) {
    // Some embedded macOS Node executables cannot load Rollup's native module.
    // In that case use Vite's existing esbuild dependency, with no new install.
    if (error.code !== 'ERR_DLOPEN_FAILED') throw error
    const require = createRequire(import.meta.url)
    const esbuild = createRequire(require.resolve('vite'))('esbuild')
    const result = await esbuild.build({
      stdin: {contents: source, sourcefile: entry, resolveDir: root},
      bundle: true, write: false, format: 'iife', target: 'es2022', minify: true, define
    })
    if (result.outputFiles.length !== 1) throw new Error('构建结果包含额外文件')
    return result.outputFiles[0].text
  }
  const result = await vite.build({
    root, configFile: false, publicDir: false, logLevel: 'error', define,
    plugins: [{
      name: 'blind-skies-offline-images',
      enforce: 'pre',
      load(id) { if (id === entry) return source }
    }],
    build: {
      write: false, target: 'es2022', minify: 'esbuild',
      lib: {entry, formats: ['iife'], name: 'BlindSkies'},
      rollupOptions: {output: {inlineDynamicImports: true}}
    }
  })
  const output = [result].flat().flatMap(item => item.output)
  const [chunk] = output
  if (output.length !== 1 || chunk.type !== 'chunk' || chunk.imports.length || chunk.dynamicImports.length) {
    throw new Error('构建结果包含额外的文件，请先内联所有依赖')
  }
  return chunk.code
}

export async function buildPage() {
  const html = await readFile(join(root, 'index.html'), 'utf8')
  const styles = await readFile(join(root, 'app.css'), 'utf8')
  const images = new Map()
  function register(path) {
    if (!/^\.\/(?:assets\/(?:sky|S|F|B)\.webp|art\.svg)$/.test(path)) {
      throw new Error('尚未配置离线图片 ' + path)
    }
    if (!images.has(path)) images.set(path, images.size)
    return images.get(path)
  }

  // CSS and JS both address one image table. Each data URL occurs only once.
  if (/@import\s/i.test(styles)) throw new Error('离线样式不能引用外部样式表')
  const css = styles.replace(/url\(\s*(["']?)(.*?)\1\s*\)/gi, (raw, _, path) => {
    if (/^(?:data:|#)/.test(path)) return raw
    return 'var(--bs-image-' + register(path) + ')'
  })
  const source = (await readFile(entry, 'utf8')).replace(/(["'`])(\.\/(?:assets\/[^"'`]+?\.webp|art\.svg))\1/g,
    (_, quote, path) => '__bsImages[' + register(path) + ']')
  const code = await bundle(source)
  if (/\.\/assets\/|\.\/art\.svg/.test(code)) throw new Error('脚本中仍有未内联图片')
  const data = await Promise.all([...images.keys()].map(async path => {
    const mime = path.endsWith('.svg') ? 'image/svg+xml' : 'image/webp'
    return 'data:' + mime + ';base64,' + (await readFile(join(root, path))).toString('base64')
  }))
  const js = `window.OFFLINE=true;
const __bsImages=${JSON.stringify(data)};
__bsImages.forEach((src,i)=>document.documentElement.style.setProperty('--bs-image-'+i,'url("'+src+'")'));
${code}`
  const page = html
    .replace('<head>', `<head>\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:">`)
    .replace(/<link\b[^>]*href=["']\.\/app\.css["'][^>]*>/i,
      () => '<style>\n' + css.replace(/<\/style/gi, '<\\/style') + '\n</style>')
    .replace(/<script\b[^>]*src=["']\.\/app\.mjs["'][^>]*>\s*<\/script>/i,
      () => '<script>\n' + js.replace(/<\/script/gi, '<\\/script') + '\n</script>')
  if (!page.includes('window.OFFLINE=true;') || !page.includes('<style>')) {
    throw new Error('未找到页面的脚本或样式入口')
  }
  return page
}

if (existsSync(process.argv[1]) && realpathSync(process.argv[1]) === here) {
  const page = await buildPage()
  const file = join(root, '盲空.html')
  await writeFile(file, page)
  console.log('已生成 ' + file + ' (' + Math.ceil(Buffer.byteLength(page) / 1024) + ' KiB)')
}
