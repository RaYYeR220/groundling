'use client';

import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

export function Qr({ value }: { value: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(value, { margin: 0, width: 440, errorCorrectionLevel: 'M', color: { dark: '#0e0e0cff', light: '#ffffffff' } }).then(setSrc, () => setSrc(''));
  }, [value]);
  return <div className="qr">{src && <img src={src} alt="Fiber invoice QR code" width={196} height={196} style={{ width: '100%', height: '100%' }} />}</div>;
}
