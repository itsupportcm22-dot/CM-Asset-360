import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Camera, Search } from 'lucide-react';
import { list } from '../services/data';
import { Modal } from './ui';

type Detector = {
  detect: (source: HTMLVideoElement | ImageBitmap) => Promise<{ rawValue: string }[]>;
};
type DetectorConstructor = new (options: { formats: string[] }) => Detector;

export function parseAssetPathFromScan(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Support direct relative path or URL from ANY origin/domain/IP so printed labels never break on migration.
  const match = trimmed.match(/\/assets\/([a-zA-Z0-9_-]+)/);
  if (match) return '/assets/' + match[1];
  return null;
}

type ScanDetectResult = void | boolean | { ok: boolean; message?: string };

export function Scanner({
  onClose,
  onDetectAssetId,
  continuous = false,
}: {
  onClose: () => void;
  onDetectAssetId?: (assetId: string) => ScanDetectResult | Promise<ScanDetectResult>;
  continuous?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const lastScanRef = useRef<{ value: string; at: number }>({ value: '', at: 0 });
  const onCloseRef = useRef(onClose);
  const onDetectRef = useRef(onDetectAssetId);
  onCloseRef.current = onClose;
  onDetectRef.current = onDetectAssetId;
  const navigate = useNavigate();
  const [cameraReady, setCameraReady] = useState(false);
  const [message, setMessage] = useState('กำลังเปิดกล้อง…');
  const [manual, setManual] = useState('');
  const [searching, setSearching] = useState(false);

  const handleDecoded = useCallback(
    async (raw: string, fromCamera = false): Promise<boolean> => {
      const value = raw.trim();
      if (!value) return false;

      if (fromCamera) {
        const now = Date.now();
        if (lastScanRef.current.value === value && now - lastScanRef.current.at < 2500) {
          return false;
        }
        lastScanRef.current = { value, at: now };
      }

      // 1) Check if it's an Asset QR URL or path (/assets/<id>) from any origin
      const directPath = parseAssetPathFromScan(value);
      if (directPath) {
        const assetId = directPath.replace('/assets/', '');
        if (onDetectRef.current) {
          setSearching(true);
          try {
            const res = await onDetectRef.current(assetId);
            if (continuous) {
              const feedback =
                res && typeof res === 'object' && 'message' in res && res.message
                  ? res.message
                  : res === false
                    ? `ไม่พบข้อมูลทรัพย์สินสำหรับรหัสนี้`
                    : `สแกนรหัสแล้ว — พร้อมสแกนรายการถัดไป`;
              setMessage(feedback);
              if (!(res && typeof res === 'object' && !res.ok) && res !== false) setManual('');
              return false;
            }
          } finally {
            setSearching(false);
          }
        } else {
          navigate(directPath);
        }
        onCloseRef.current();
        return true;
      }

      // 2) Otherwise look up by Asset Code / Barcode / Asset Tag / Serial Number
      setSearching(true);
      try {
        const res = await list('assets', {
          search: value,
          size: 10,
          select: 'id,code,name,barcode,asset_tag,serial_number',
        });
        const needle = value.toLowerCase();
        const exact =
          res.rows.find((r) =>
            [r.code, r.barcode, r.asset_tag, r.serial_number, r.id].some(
              (v) => v && String(v).toLowerCase() === needle,
            ),
          ) ?? (res.rows.length === 1 ? res.rows[0] : null);
        if (exact) {
          if (onDetectRef.current) {
            const detectRes = await onDetectRef.current(exact.id);
            if (continuous) {
              const feedback =
                detectRes && typeof detectRes === 'object' && 'message' in detectRes && detectRes.message
                  ? detectRes.message
                  : detectRes === false
                    ? `ไม่พบ ${exact.code ?? exact.name} ในรอบตรวจนับนี้`
                    : `พบ ${exact.code ?? exact.name} — พร้อมสแกนรายการถัดไป`;
              setMessage(feedback);
              if (!(detectRes && typeof detectRes === 'object' && !detectRes.ok) && detectRes !== false) {
                setManual('');
              }
              return false;
            }
          } else {
            navigate('/assets/' + exact.id);
          }
          onCloseRef.current();
          return true;
        }
        setMessage(`ไม่พบทรัพย์สินที่ตรงกับ "${value}" กรุณาตรวจสอบรหัสหรือลองสแกนใหม่`);
        return false;
      } catch {
        setMessage('ค้นหาทรัพย์สินไม่สำเร็จ กรุณาลองอีกครั้ง');
        return false;
      } finally {
        setSearching(false);
      }
    },
    [continuous, navigate],
  );

  useEffect(() => {
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMessage(
          'อุปกรณ์นี้ไม่รองรับการเปิดกล้องผ่านเบราว์เซอร์ กรุณาสแกนด้วยเครื่องยิงบาร์โค้ด พิมพ์รหัสทรัพย์สิน หรือเลือกรูปถ่ายด้านล่าง',
        );
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (video.current) {
          video.current.srcObject = stream;
          await video.current.play();
        }
        setCameraReady(true);
        const ctor = (window as unknown as { BarcodeDetector?: DetectorConstructor })
          .BarcodeDetector;
        const nativeDetector = ctor
          ? new ctor({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a'] })
          : null;
        setMessage(
          continuous
            ? nativeDetector
              ? 'โหมดสแกนต่อเนื่อง · หันกล้องไปที่ป้ายทรัพย์สินทีละชิ้น'
              : 'โหมดสแกนต่อเนื่อง · เบราว์เซอร์นี้รองรับสแกนคิวอาร์โค้ดผ่านกล้อง (หากใช้บาร์โค้ดแท่งให้พิมพ์หรือยิงปืน USB ด้านล่าง)'
            : nativeDetector
              ? 'หันกล้องไปที่คิวอาร์โค้ดหรือบาร์โค้ดบนป้ายทรัพย์สิน'
              : 'หันกล้องไปที่คิวอาร์โค้ดบนป้ายทรัพย์สิน (หากใช้บาร์โค้ดแท่งให้พิมพ์หรือยิงปืน USB ด้านล่าง)',
        );
        // Load pure-JS jsQR fallback automatically on iOS Safari / Firefox / unsupported browsers.
        const jsQR = nativeDetector ? null : (await import('jsqr')).default;

        const scan = async () => {
          if (stopped || !video.current) return;
          try {
            if (nativeDetector) {
              const codes = await nativeDetector.detect(video.current);
              for (const code of codes) {
                if (await handleDecoded(code.rawValue, true)) return;
              }
            } else if (jsQR && canvas.current && video.current.videoWidth > 0) {
              const ctx = canvas.current.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                canvas.current.width = video.current.videoWidth;
                canvas.current.height = video.current.videoHeight;
                ctx.drawImage(video.current, 0, 0);
                const img = ctx.getImageData(0, 0, canvas.current.width, canvas.current.height);
                const decoded = jsQR(img.data, img.width, img.height, {
                  inversionAttempts: 'dontInvert',
                });
                if (decoded?.data && (await handleDecoded(decoded.data, true))) return;
              }
            }
          } catch {
            // Keep scanning quietly on transient frame errors.
          }
          timer = setTimeout(() => void scan(), 350);
        };
        void scan();
      } catch {
        setCameraReady(false);
        setMessage(
          'เปิดกล้องไม่สำเร็จ กรุณาอนุญาตการใช้กล้อง หรือยิงบาร์โค้ด / พิมพ์รหัสทรัพย์สินด้านล่าง',
        );
      }
    }
    void start();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [continuous, handleDecoded]);

  async function scanFromImageFile(file: File) {
    setSearching(true);
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      const ctor = (window as unknown as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
      if (ctor) {
        try {
          const detector = new ctor({
            formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a'],
          });
          const codes = await detector.detect(bitmap);
          if (codes[0]?.rawValue) {
            await handleDecoded(codes[0].rawValue);
            return;
          }
        } catch {
          // Fall through to jsQR below.
        }
      }
      const jsQR = (await import('jsqr')).default;
      const offscreen = document.createElement('canvas');
      offscreen.width = bitmap.width;
      offscreen.height = bitmap.height;
      const ctx = offscreen.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(bitmap, 0, 0);
      const img = ctx.getImageData(0, 0, offscreen.width, offscreen.height);
      const decoded = jsQR(img.data, img.width, img.height);
      if (decoded?.data) {
        await handleDecoded(decoded.data);
      } else {
        setMessage('ไม่พบคิวอาร์โค้ดหรือบาร์โค้ดในภาพที่เลือก ลองถ่ายให้ชัดและสว่างขึ้น');
      }
    } catch {
      setMessage('ไม่สามารถอ่านภาพที่เลือกได้ กรุณาลองใหม่หรือพิมพ์รหัสทรัพย์สิน');
    } finally {
      bitmap?.close();
      setSearching(false);
    }
  }

  const isCoarsePointer =
    typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

  return (
    <Modal title="สแกนคิวอาร์โค้ด / บาร์โค้ดทรัพย์สิน" onClose={onClose}>
      <video
        ref={video}
        muted
        playsInline
        className="scanner-video"
        style={cameraReady ? undefined : { display: 'none' }}
      />
      <canvas ref={canvas} style={{ display: 'none' }} />
      <p role="status" className="muted" style={{ marginTop: 10 }}>
        {message}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleDecoded(manual);
        }}
      >
        <label>
          รหัสทรัพย์สิน / บาร์โค้ด / หมายเลขเครื่อง / URL คิวอาร์โค้ด
          <input
            autoFocus={!isCoarsePointer}
            placeholder="เช่น AST-000001, SN2026-101 หรือยิงจากปืนบาร์โค้ด USB…"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            required
          />
        </label>
        <div className="form-actions" style={{ justifyContent: 'space-between' }}>
          <label className="button" style={{ margin: 0 }}>
            <Camera size={16} />
            สแกนจากรูปภาพ
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(e) => {
                if (e.target.files?.[0]) void scanFromImageFile(e.target.files[0]);
                e.target.value = '';
              }}
            />
          </label>
          <button className="primary" disabled={searching}>
            <Search size={16} />
            {searching
              ? 'กำลังค้นหา…'
              : onDetectAssetId
                ? 'บันทึกตรวจพบ'
                : 'เปิดข้อมูลทรัพย์สิน'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
