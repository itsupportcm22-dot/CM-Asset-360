import { Component, type ErrorInfo, type ReactNode } from 'react';

export default class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean; message: string }
> {
  state = { failed: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { failed: true, message: error?.message ?? '' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[CM Asset 360] Unhandled UI error:', error, info.componentStack);
  }

  render() {
    if (this.state.failed)
      return (
        <div className="empty" role="alert" style={{ minHeight: '60vh', justifyContent: 'center' }}>
          <h1>เกิดข้อผิดพลาดในหน้าจอ</h1>
          <p>กรุณาโหลดหน้าใหม่หรือกลับไปหน้าแดชบอร์ด ข้อมูลที่ยังไม่บันทึกอาจสูญหาย</p>
          <div className="actions" style={{ justifyContent: 'center', marginTop: 8 }}>
            <button
              type="button"
              onClick={() => {
                window.location.href = '/';
              }}
            >
              กลับหน้าแดชบอร์ด
            </button>
            <button type="button" className="primary" onClick={() => window.location.reload()}>
              โหลดหน้าใหม่
            </button>
          </div>
        </div>
      );
    return this.props.children;
  }
}
