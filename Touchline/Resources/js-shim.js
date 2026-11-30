/* JavaScriptCore embeds ECMAScript without the browser's UTF-8 codec. */
if(typeof TextDecoder==='undefined'){
 globalThis.TextDecoder=class{
   decode(input=new Uint8Array()){
     const a=input instanceof ArrayBuffer?new Uint8Array(input):input;const chunks=[];
     for(let i=0;i<a.length;){const c=a[i++];let cp=c;
       if(c>=240){cp=(c&7)<<18|(a[i++]&63)<<12|(a[i++]&63)<<6|(a[i++]&63)}
       else if(c>=224){cp=(c&15)<<12|(a[i++]&63)<<6|(a[i++]&63)}
       else if(c>=192){cp=(c&31)<<6|(a[i++]&63)}
       chunks.push(String.fromCodePoint(cp>0x10ffff?0xfffd:cp));
     }return chunks.join('');
   }
 };
}
if(typeof TextEncoder==='undefined')globalThis.TextEncoder=class{encode(s){return Uint8Array.from(unescape(encodeURIComponent(s)),x=>x.charCodeAt(0))}};

