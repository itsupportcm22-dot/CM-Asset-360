export const theme = {
  name: 'CM Asset 360',
  subtitle: 'ระบบจัดการทรัพย์สินและซ่อมบำรุงองค์กร',
  logo: '/company-logo.png',
  currency: 'THB',
  navy: '#132b46',
  red: '#b34542',
  gold: '#b18b43',
};
export const money = (n: number, decimals = 0) =>
  new Intl.NumberFormat('th-TH', {
    style: 'currency',
    currency: theme.currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals > 0 ? decimals : Number.isInteger(n) ? 0 : 2,
  }).format(Number.isFinite(n) ? n : 0);
