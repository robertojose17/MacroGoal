// Preserve leading zeros and leave canonicalization/catalog identity to lookup-barcode.
// Accept package EAN-8/UPC-E, UPC-A, EAN-13 and GTIN-14 digit formats.
export function packageBarcodeInput(value: string): string | null {
  const barcode=value.trim();
  return /^(?:\d{8}|\d{12,14})$/.test(barcode) ? barcode : null;
}

export function hasValidProductGtin(value: string): boolean {
  if (!/^(?:\d{8}|\d{12,14})$/.test(value) || /^0+$/.test(value)) return false;
  let sum=0;
  for(let i=value.length-2,w=3;i>=0;i--,w=4-w)sum+=Number(value[i])*w;
  return (10-sum%10)%10===Number(value[value.length-1]);
}

/** Only an explicit GS1 product identity can enter the numeric catalog lookup. */
export function gs1ProductGtin(type:string, input:string):string|null {
  if(typeof type!=='string'||typeof input!=='string'||input.length>2048)return null;
  const kind=type.toLowerCase().replace(/^.*\./,'').replace(/[-_]/g,'');
  if(!['code128','datamatrix','qr'].includes(kind))return null;
  const text=input.trim().replace(kind==='qr'?/^\]Q1/:kind==='datamatrix'?/^\]d1/:/^$/,'');
  if(!text)return null;
  let gtin:string|undefined;
  if(kind!=='code128'&&/^https:\/\//i.test(text)){
    // Recognize uncompressed GS1 Digital Link locally. Do not open or send URLs.
    const link=/^https:\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::443)?([^?#\s]*)(?:\?[^#\s]*)?(?:#[^\s]*)?$/i.exec(text);
    if(!link)return null;
    const path=link[2].split('/').slice(1);
    const positions=path.flatMap((part,i)=>part==='01'&&/^\d{14}$/.test(path[i+1]??'')?[i]:[]);
    if(positions.length!==1)return null;
    const i=positions[0], rest=path.slice(i+2);
    if(rest.length%2!==0)return null;
    const order=['22','10','21'];
    let last=-1;
    for(let k=0;k<rest.length;k+=2){
      const position=order.indexOf(rest[k]);
      if(position<=last||!/^(?:[A-Za-z0-9!$&'()*+,.:=@_~-]|%[0-9A-Fa-f]{2}){1,20}$/.test(rest[k+1]))return null;
      last=position;
    }
    gtin=path[i+1];
  }else{
    const marker=kind==='code128'?']C1':kind==='datamatrix'?']d2':']Q3';
    // These retail date AIs have exactly six digits. Walk only known fixed
    // fields before AI (01), never search inside an opaque lot or serial.
    const stripDates=(value:string)=>value.replace(/^(?:(?:11|12|13|15|16|17)\d{6}\u001d?)*/,'');
    const formatted=/^\(01\)(\d{14})(?:$|\(\d{2,4}\))/.exec(
      text.replace(/^(?:\((?:11|12|13|15|16|17)\)\d{6})*/,''),
    );
    if(formatted)gtin=formatted[1];
    else if(text.startsWith(marker)||text.startsWith('\u001d')){
      const element=text.startsWith(marker)?text.slice(3):text.slice(1);
      gtin=/^01(\d{14})(?:$|\u001d|\d{2})/.exec(stripDates(element))?.[1];
    }else if(kind!=='qr'||text.includes('\u001d')){
      // Native readers may strip the FNC1 marker. Require the fixed leading AI
      // and, if other data follows, a recognizable first attribute.
      gtin=/^01(\d{14})(?:$|\u001d|(?:11|13|15|16|17)\d{6}|(?:10|21|22)[A-Za-z0-9]|310\d{7})/.exec(stripDates(text))?.[1];
    }
  }
  if(!gtin||!hasValidProductGtin(gtin))return null;
  // AI (01) uses a 14-character field. Strip only recognized GS1 filler
  // prefixes so a 2D code can find the same retail row as its 1D label.
  // A nonzero GTIN-14 packaging indicator must never be discarded.
  if(gtin.startsWith('000000'))return gtin.slice(6);
  if(gtin.startsWith('00'))return gtin.slice(2);
  if(gtin.startsWith('0'))return gtin.slice(1);
  return gtin;
}

/** Amazon inventory labels are not global product IDs, even when they scan successfully. */
export function isAmazonInventoryBarcode(type:string,data:string):boolean {
  if(typeof type!=='string'||typeof data!=='string')return false;
  const kind=type.toLowerCase().replace(/^.*\./,'').replace(/[-_]/g,'');
  return ['code128','code39','code93'].includes(kind)&&/^X[A-Z0-9]{9}$/i.test(data.trim());
}
