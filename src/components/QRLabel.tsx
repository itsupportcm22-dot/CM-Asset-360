import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import type { Row } from '../types/domain';
import { theme } from '../lib/theme';
import { useQuery } from '@tanstack/react-query';
import { get } from '../services/data';
import { code128SvgBars } from '../lib/barcode';

export type LabelSize = 'a4' | 'thermal-50x30' | 'thermal-70x40';

export function QRLabel({
  asset,
  size = 'a4',
  showBarcode = true,
  companyName = theme.name,
  departmentName,
}: {
  asset: Row;
  size?: LabelSize;
  showBarcode?: boolean;
  companyName?: string;
  departmentName?: string;
}) {
  const department = useQuery({
    queryKey: ['label-department', asset.department_id],
    queryFn: () => get('departments', String(asset.department_id)),
    enabled: departmentName === undefined && Boolean(asset.department_id),
    staleTime: 300000,
  });
  const resolvedDeptName =
    departmentName !== undefined ? departmentName : String(department.data?.name ?? '');
  const [png, setPng] = useState('');
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setError(false);
    setPng('');
    void QRCode.toDataURL(window.location.origin + '/assets/' + asset.id, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setPng(url);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [asset.id]);

  const barcodeValue = String(asset.barcode || asset.code || '');
  const bars = useMemo(
    () => (showBarcode && barcodeValue ? code128SvgBars(barcodeValue) : null),
    [showBarcode, barcodeValue],
  );

  return (
    <article className={'qr-label qr-size-' + size}>
      <div className="qr-label-brand">
        <span className="qr-brand-logo" aria-hidden="true" />
        <strong>{companyName}</strong>
      </div>
      <div className="qr-label-body">
        {png ? (
          <img src={png} alt={'คิวอาร์โค้ดสำหรับ ' + asset.code} />
        ) : error ? (
          <p role="alert">สร้างคิวอาร์โค้ดไม่สำเร็จ</p>
        ) : (
          <p>กำลังสร้างคิวอาร์โค้ด…</p>
        )}
        <div className="qr-label-info">
          <b>{asset.code}</b>
          <span>{asset.name}</span>
          {resolvedDeptName && <small>{resolvedDeptName}</small>}
          {asset.serial_number && <small>S/N: {asset.serial_number}</small>}
        </div>
      </div>
      {bars && (
        <svg
          className="barcode-svg"
          viewBox={`0 0 ${bars.width} 36`}
          preserveAspectRatio="none"
          role="img"
          aria-label={'บาร์โค้ด ' + barcodeValue}
        >
          {bars.rects.map((rect, idx) => (
            <rect key={idx} x={rect.x} y={0} width={rect.w} height={36} fill="#111111" />
          ))}
        </svg>
      )}
      {png && (
        <a className="button no-print" href={png} download={String(asset.code) + '.png'}>
          ดาวน์โหลด PNG
        </a>
      )}
    </article>
  );
}
