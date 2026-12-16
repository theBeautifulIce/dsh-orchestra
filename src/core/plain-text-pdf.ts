import { OrchError } from './errors.ts'

// One narrow producer: horizontal plain text, no active objects, attachments,
// hyperlinks, markup, compression or external content. Never splice source
// bytes into PDF syntax. UniGB-UCS2-H consumes two-byte big-endian codes.
export function plainTextPdf(text:string):Buffer {
  if (!text.trim() || !/^[\x20-\x7e\t\n\r\u3000-\u303f\u4e00-\u9fa5\uff01-\uff5e\u2010-\u201d\u2026\u00b7]+$/u.test(text))
    throw new OrchError('PAYLOAD_SCHEMA_INVALID','这份原件含有纯文本 PDF 无法准确显示的字符')
  const lines:string[]=[]
  for (const value of text.replace(/\r\n?/gu,'\n').replaceAll('\t','    ').split('\n')){
    for(let i=0;i<value.length||i===0;i+=41)lines.push(value.slice(i,i+41))
    if(lines.length>540)throw new OrchError('RANGE_TOO_LARGE','纯文本 PDF 超出本次支持的页数')
  }
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>','',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [4 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor 5 0 R /DW 1000 >>',
    '<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>',
  ]
  const pages:string[]=[]
  for(let offset=0;offset<lines.length;offset+=44){
    const id=objects.length+1
    pages.push(id+' 0 R')
    const body=lines.slice(offset,offset+44).map(line=>'<'+Buffer.from(line,'utf16le').swap16().toString('hex')+'> Tj T*').join('\n')
    const stream='BT /F1 12 Tf 50 785 Td 16 TL\n'+body+'\nET\n'
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(id+1)+' 0 R >>',
      '<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream')
  }
  objects[1]='<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.join(' ')+'] >>'
  let pdf='%PDF-1.4\n'
  const entries=['0000000000 65535 f ']
  for(const object of objects){
    const n=entries.length
    entries.push(String(pdf.length).padStart(10,'0')+' 00000 n ')
    pdf+=n+' 0 obj\n'+object+'\nendobj\n'
  }
  const xref=pdf.length
  pdf+='xref\n0 '+entries.length+'\n'+entries.join('\n')+'\ntrailer\n<< /Root 1 0 R /Size '+entries.length+' >>\nstartxref\n'+xref+'\n%%EOF\n'
  if(pdf.length>65536)throw new OrchError('RANGE_TOO_LARGE','生成的 PDF 超过 64 KiB')
  return Buffer.from(pdf,'ascii')
}
