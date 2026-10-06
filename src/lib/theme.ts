export const theme = {
  name: 'CM Asset 360',
  subtitle: 'Enterprise Asset & Maintenance Management',
  currency: 'THB',
  navy: '#132b46',
  red: '#b34542',
  gold: '#b18b43',
};
export const money = (n: number) =>
  new Intl.NumberFormat('en-TH', {
    style: 'currency',
    currency: theme.currency,
    maximumFractionDigits: 0,
  }).format(n);
