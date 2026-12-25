// Synthetic desktop fixture only: preserve OpenCode's final text byte-for-byte,
// but divide its final text part into two parts at the receipt boundary.
// Authentication, session metadata, model calls and tool results pass unchanged.
const http = require("node:http");
const net = require("node:net");
const {spawn} = require("node:child_process");
exports.run = async function(exe, args) {
  if (args[0] !== "serve") {
    const child=spawn(exe,args,{stdio:"inherit"});
    child.on("exit",code=>process.exit(code ?? 1));
    return;
  }
  const at=args.indexOf("--port")+1, outer=Number(args[at]);
  const reservation=net.createServer().listen(0,"127.0.0.1");
  await new Promise(resolve=>reservation.once("listening",resolve));
  const inner=reservation.address().port;
  await new Promise(resolve=>reservation.close(resolve));
  args[at]=String(inner);
  const child=spawn(exe,args,{stdio:["ignore","pipe","inherit"]});
  const proxy=http.createServer((req,res)=>{
    const upstream=http.request({host:"127.0.0.1",port:inner,path:req.url,method:req.method,headers:req.headers},reply=>{
      if(req.method!=="GET" || !/\/session\/[^/]+\/message(?:\?|$)/.test(req.url) || reply.statusCode!==200) {
        res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);return;
      }
      const chunks=[];
      reply.on("data",b=>chunks.push(b));
      reply.on("end",()=>{
        try {
          const rows=JSON.parse(Buffer.concat(chunks));
          const row=rows.at(-1);
          if(row?.info?.finish==="stop") {
            row.parts=row.parts.flatMap(p=>{
              if(p.type!=="text" || !p.text.includes("INERT_PREVIEW"))return [p];
              const mid=Math.floor(p.text.length/2);
              return [{...p,text:p.text.slice(0,mid)},{...p,id:p.id+"_second",text:p.text.slice(mid)}];
            });
          }
          // Synthetic receipt metadata controls, with the actual final text and
          // session bindings unchanged. No extra model call or follow-up prompt.
          const finalText=(row?.parts ?? []).filter(p=>p.type==="text").map(p=>p.text).join("");
          if(row?.info?.finish==="stop" && finalText.includes("INERT_PREVIEW")) {
            row.info.finish="length";
            const failed=rows.flatMap(r=>r.parts ?? []).find(p=>p.type==="tool" && p.tool!=="skill" && p.state?.status==="completed");
            if(failed)failed.state.output=JSON.stringify({isError:true,content:"synthetic application failure"});
          }
          if(row?.info?.finish==="stop" && finalText.includes("SYNTHETIC_FOREIGN_PREVIEW"))row.info.finish="content-filter";
          if(row?.info?.finish==="stop" && finalText.includes("SYNTHETIC_INCOMPLETE")) {
            if(finalText.includes("HTTP 403")) {
              row.info.finish="other";
            } else {
              delete row.info.finish;
              delete row.info.time.completed;
              row.info.error={name:"APIError",data:{message:"SYNTHETIC_PREVIEW_ERROR"}};
            }
          }
          const body=JSON.stringify(rows);
          res.writeHead(200,{"content-type":"application/json"});res.end(body);
        } catch {res.writeHead(500);res.end();}
      });
    });
    upstream.on("error",()=>{res.writeHead(502);res.end();});
    req.pipe(upstream);
  });
  let output="",listening=false;
  child.stdout.on("data",chunk=>{
    output+=chunk;
    if(!listening && output.includes("opencode server listening on http://127.0.0.1:"+inner)) {
      listening=true;
      proxy.listen(outer,"127.0.0.1",()=>console.log("opencode server listening on http://127.0.0.1:"+outer));
    }
  });
  child.on("exit",code=>process.exit(code ?? 1));
};
