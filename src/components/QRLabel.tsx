import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { Row } from '../types/domain';
import { theme } from '../lib/theme';
import { useQuery } from '@tanstack/react-query';
import { get } from '../services/data';
export function QRLabel({ asset }: { asset: Row }) {
  const department = useQuery({
    queryKey: ['label-department', asset.department_id],
    queryFn: () => get('departments', String(asset.department_id)),
    enabled: Boolean(asset.department_id),
    staleTime: 60000,
  });
  const [png, setPng] = useState(''),
    [error, setError] = useState(false);
  useEffect(() => {
    void QRCode.toDataURL(window.location.origin + '/assets/' + asset.id, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
    })
      .then(setPng)
      .catch(() => setError(true));
  }, [asset.id]);
  return (
    <article className="qr-label">
      <strong>{theme.name}</strong>
      {png ? (
        <img src={png} alt={'QR code for ' + asset.code} />
      ) : error ? (
        <p role="alert">Unable to generate QR</p>
      ) : (
        <p>Generating QR…</p>
      )}
      <b>{asset.code}</b>
      <span>{asset.name}</span>
      {department.data?.name && <span>{department.data.name}</span>}
      <a className="button no-print" href={png || undefined} download={String(asset.code) + '.png'}>
        Download PNG
      </a>
    </article>
  );
}
