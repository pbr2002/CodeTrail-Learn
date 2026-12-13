import {readFileSync,writeFileSync} from 'node:fs'
const read = file => readFileSync(file,'utf8').trimEnd()
const demo = ['RouteTest.kt','Router.kt','Config.kt','FakeServer.kt'].map(path => ({path,text:read('example/'+path)}))
const js = ['analysis','walk','intro','diff-core','mentor','diff','app'].map(n=>read('src/'+n+'.js')).join('\n')
const html = read('src/page.html').replace('/*css*/',()=>read('src/styles.css')+'\n'+read('src/diff.css')+'\n'+read('src/mentor.css'))
    .replace('/*code*/',()=> 'const demo = '+JSON.stringify(demo).replace(/</g,'\\u003c')+';\n'+js)
writeFileSync('index.html',html.replace('<html lang=', '<!--\n'+read('LICENSE')+'\n-->\n<html lang=')+'\n')
