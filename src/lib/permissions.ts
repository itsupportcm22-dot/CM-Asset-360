import type { Action, Grant } from '../types/domain';

export const actions: Action[] = [
  'view',
  'create',
  'update',
  'delete',
  'approve',
  'export',
  'manage',
];

export const can = (grants: Grant[], module: string, action: Action) =>
  grants.some(
    (g) =>
      (g.module === module || g.module === '*') && (g.action === action || g.action === 'manage'),
  );

const dbErrorMap: Record<string, string> = {
  INSUFFICIENT_STOCK: 'สต็อกไม่เพียงพอ กรุณารับอะไหล่เข้าคลังก่อนเบิก',
  RETURN_EXCEEDS_ISSUED: 'ไม่สามารถคืนอะไหล่เกินจำนวนที่เบิกให้ใบงานนี้',
  WO_NOT_OPEN_FOR_PARTS: 'กรุณาเลือกใบงานซ่อมที่ยังเปิดอยู่',
  STOCK_ADJUST_APPROVAL_REQUIRED: 'การปรับยอดสต็อกต้องได้รับสิทธิ์อนุมัติ',
  TECHNICIAN_WO_FORBIDDEN: 'สามารถเบิกหรือคืนอะไหล่ได้เฉพาะใบงานที่ได้รับมอบหมาย',
  TECHNICIAN_REQUIRES_WO: 'กรุณาระบุใบงานซ่อมที่ได้รับมอบหมาย',
  TECHNICIAN_KIND_FORBIDDEN: 'ช่างซ่อมทำรายการได้เฉพาะเบิกออกหรือคืนเข้าคลัง',
  TECHNICIAN_EDIT_RESTRICTED: 'ไม่มีสิทธิ์เปลี่ยนผู้รับผิดชอบ ทรัพย์สิน หรือหมายเหตุหัวหน้างาน',
  REQUESTER_EDIT_RESTRICTED: 'แก้ไขได้เฉพาะรายการแจ้งซ่อมของตนเองที่ยังอยู่ในสถานะแจ้งใหม่',
  NEW_REQUEST_MUST_START_NEW: 'รายการแจ้งซ่อมใหม่ต้องเริ่มด้วยสถานะแจ้งใหม่',
  WO_INVALID_INITIAL_STATUS: 'ใบงานซ่อมใหม่ต้องเริ่มด้วยสถานะเปิดงานหรือมอบหมายแล้ว',
  WO_REQUEST_ASSET_MISMATCH: 'รายการแจ้งซ่อมและใบงานต้องอ้างอิงทรัพย์สินเดียวกัน',
  WO_PARTS_COST_READONLY: 'ค่าอะไหล่คำนวณอัตโนมัติจากรายการเบิกสต็อก ไม่สามารถแก้ไขโดยตรงได้',
  WO_CANNOT_REOPEN: 'ไม่สามารถเปิดใบงานที่ปิดหรือยกเลิกแล้วได้',
  WO_APPROVAL_REQUIRED: 'การตรวจรับหรือปิดใบงานต้องได้รับสิทธิ์อนุมัติ',
  WO_INVALID_TRANSITION: 'ลำดับสถานะใบงานไม่ถูกต้อง กรุณาซ่อมเสร็จและตรวจรับก่อนปิดใบงาน',
  WO_COMPLETION_REQUIRES_DETAILS: 'กรุณาบันทึกเวลาเริ่มและรายละเอียดการซ่อมก่อนระบุว่าซ่อมเสร็จ',
  ASSET_NOT_FOUND: 'ไม่พบทรัพย์สินที่อ้างอิง',
  PART_NOT_FOUND: 'ไม่พบอะไหล่ที่อ้างอิง',
  ASSET_ALREADY_DISPOSED: 'ทรัพย์สินนี้จำหน่ายแล้ว ไม่สามารถดำเนินการเพิ่มเติมได้',
  LOAN_REQUIRES_RETURN_DATE: 'การให้ยืมทรัพย์สินต้องระบุกำหนดคืน',
  MOVEMENT_REQUIRES_TARGET: 'กรุณาระบุปลายทางอย่างน้อย 1 รายการ (สถานที่ พนักงาน แผนก สาขา หรืออาคาร)',
  DISPOSAL_APPROVAL_INVALID: 'ไม่มีสิทธิ์อนุมัติ หรือรายการไม่ได้อยู่ในสถานะรออนุมัติ',
  DISPOSAL_NOT_PENDING: 'รายการจำหน่ายนี้ไม่ได้อยู่ในสถานะรออนุมัติ',
  PM_GENERATE_FORBIDDEN: 'คุณไม่มีสิทธิ์สร้างใบงานตามแผนบำรุงรักษา',
};

export function friendlyError(error: unknown): string {
  const errObj = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : null;
  const code = errObj && 'code' in errObj ? String(errObj.code ?? '') : '';
  const rawMessage =
    error instanceof Error
      ? error.message
      : errObj && 'message' in errObj
        ? String(errObj.message ?? '')
        : '';

  if (rawMessage && dbErrorMap[rawMessage]) return dbErrorMap[rawMessage];
  for (const [token, thai] of Object.entries(dbErrorMap)) {
    if (rawMessage.includes(token)) return thai;
  }

  if (code === '23505') {
    if (rawMessage.includes('one_pending_disposal_per_asset'))
      return 'ทรัพย์สินนี้มีคำขอจำหน่ายที่รออนุมัติอยู่แล้ว';
    if (rawMessage.includes('one_work_order_per_request'))
      return 'รายการแจ้งซ่อมนี้มีใบงานซ่อมที่เปิดอยู่แล้ว';
    if (rawMessage.includes('license_asset_unique') || rawMessage.includes('license_employee_unique'))
      return 'สิทธิ์ใช้งานนี้ถูกจัดสรรให้เป้าหมายดังกล่าวแล้ว';
    return 'มีรหัสหรือความสัมพันธ์นี้ในระบบแล้ว';
  }
  if (code === '23503') return 'รายการนี้ถูกอ้างอิงอยู่ หรือไม่พบข้อมูลที่เกี่ยวข้อง';
  if (code === '42501') return 'คุณไม่มีสิทธิ์ดำเนินการนี้';
  if (code === '23514') return 'ข้อมูลไม่ผ่านเงื่อนไข กรุณาตรวจสอบจำนวน วันที่ และข้อมูลอ้างอิง';
  if (rawMessage && /[\u0e00-\u0e7f]/.test(rawMessage)) return rawMessage;
  return 'ดำเนินการไม่สำเร็จ กรุณาตรวจสอบข้อมูลและการเชื่อมต่อแล้วลองอีกครั้ง';
}
