// Node built-ins only. UI is stubbed: this is not a browser end-to-end test.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..', 'prototype');
const document = {querySelector: () => ({innerHTML:'',value:'',textContent:''}),querySelectorAll:()=>[]};
const context = vm.createContext({document, console});
vm.runInContext(fs.readFileSync(path.join(root,'adapters.js'),'utf8')+'\n'+fs.readFileSync(path.join(root,'app.js'),'utf8'),context);
const results = vm.runInContext('tests()', context);
console.log(results.join('\n'));
if(results.some(s=>s.startsWith('FAIL')))process.exitCode=1;
