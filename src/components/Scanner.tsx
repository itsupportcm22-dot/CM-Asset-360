import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from './ui';
type Detector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorConstructor = new (options: { formats: string[] }) => Detector;
export function Scanner({ onClose }: { onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null),
    navigate = useNavigate();
  const [message, setMessage] = useState('Starting camera…'),
    [manual, setManual] = useState('');
  useEffect(() => {
    let stream: MediaStream | undefined,
      timer: ReturnType<typeof setTimeout> | undefined,
      stopped = false;
    async function start() {
      const ctor = (window as unknown as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
      if (!ctor) {
        setMessage(
          'Camera scanning is not supported by this browser. Paste an asset QR URL below, or use your phone camera to open it.',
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
        video.current!.srcObject = stream;
        await video.current!.play();
        setMessage('Point your camera at an asset QR label.');
        const detector = new ctor({ formats: ['qr_code'] });
        const scan = async () => {
          if (stopped) return;
          try {
            const codes = await detector.detect(video.current!);
            for (const code of codes) {
              const url = new URL(code.rawValue, window.location.origin);
              if (url.origin === window.location.origin && /^\/assets\/[^/]+$/.test(url.pathname)) {
                navigate(url.pathname);
                onClose();
                return;
              }
            }
          } catch {
            setMessage('Unable to read this code. Try better lighting or paste the URL.');
          }
          timer = setTimeout(() => void scan(), 400);
        };
        void scan();
      } catch {
        setMessage('Camera access is unavailable. Allow camera access or paste an asset QR URL.');
      }
    }
    void start();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [navigate, onClose]);
  return (
    <Modal title="Scan an asset" onClose={onClose}>
      <video ref={video} muted playsInline className="scanner-video" />
      <p role="status">{message}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            const url = new URL(manual, window.location.origin);
            if (url.origin !== window.location.origin || !/^\/assets\/[^/]+$/.test(url.pathname))
              throw new Error();
            navigate(url.pathname);
            onClose();
          } catch {
            setMessage('Enter an asset URL from this workspace.');
          }
        }}
      >
        <label>
          Asset QR URL
          <input value={manual} onChange={(e) => setManual(e.target.value)} required />
        </label>
        <div className="form-actions">
          <button className="primary">Open asset</button>
        </div>
      </form>
    </Modal>
  );
}
