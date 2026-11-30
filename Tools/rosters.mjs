import { parquetReadObjects } from 'hyparquet';
import { decompress } from 'fzstd';
const compressors = { ZSTD: input => decompress(input) };

// The iOS client only downloads a season partition when its SHA-256 changes.
export async function readItalianSquads(buffer) {
  const rows = await parquetReadObjects({file: buffer, compressors,
    columns: ['competition','club','player','player_qid','shirt_number','position','stint','stint_date','source_title','source_revid']});
  return rows.filter(r => r.competition === 'ITA-SA').map(r => ({
    club: r.club, name: r.player, qid: r.player_qid || null, number: r.shirt_number == null ? null : Number(r.shirt_number),
    role: r.position, stint: r.stint, since: r.stint_date == null ? null : String(r.stint_date),
    source: r.source_title, revision: String(r.source_revid ?? '')
  }));
}
export function decode(base64, success, failure) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = new Uint8Array(Math.floor(base64.length * 3 / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0));
  let n=0, acc=0, bits=0;
  for (const c of base64) { const i=abc.indexOf(c); if(i<0) continue; acc=acc*64+i; bits+=6;
    if(bits>=8){bits-=8;bytes[n++]=acc>>>bits;acc&=(1<<bits)-1;} }
  readItalianSquads(bytes.buffer).then(rows=>success(JSON.stringify(rows)),err=>failure(String(err)));
}

