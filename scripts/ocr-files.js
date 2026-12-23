// Puts the payment-slip reader's files (its worker, engine and English data) into
// public/ocr, so shoppers' browsers fetch them from us and not from a third
// party. Run before every build; src/lib/slipOcr.js says where they are read from.
const fs = require('fs')
const path = require('path')
const root = path.join(__dirname, '..')
const from = (...p) => path.join(root, 'node_modules', ...p)
const to = path.join(root, 'public', 'ocr', 'v7')

if (!require(from('tesseract.js', 'package.json')).version.startsWith('7.')) {
  throw new Error('tesseract.js has a new major version: change v7 here and in src/lib/slipOcr.js')
}
fs.mkdirSync(to, { recursive: true })
const core = ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']
fs.copyFileSync(from('tesseract.js', 'dist', 'worker.min.js'), path.join(to, 'worker.min.js'))
for (const c of core) fs.copyFileSync(from('tesseract.js-core', `${c}.wasm.js`), path.join(to, `${c}.wasm.js`))
fs.copyFileSync(from('@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'), path.join(to, 'eng.traineddata.gz'))
console.log('slip reader files are in public/ocr/v7')
