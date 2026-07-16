export const theme = {
  color: {
    surface: '#F9F9F8',
    onSurface: '#1C1C1E',
    surfaceSecondary: '#FFFFFF',
    onSurfaceSecondary: '#1C1C1E',
    surfaceTertiary: '#F2F2F0',
    onSurfaceTertiary: '#3A3A3C',
    surfaceInverse: '#1C1C1E',
    onSurfaceInverse: '#FFFFFF',
    brand: '#2F4F2F',
    brandPrimary: '#2F4F2F',
    onBrandPrimary: '#FFFFFF',
    brandSecondary: '#4A6B48',
    brandTertiary: '#E8F0E7',
    onBrandTertiary: '#2F4F2F',
    success: '#34C759',
    warning: '#FF9500',
    error: '#FF3B30',
    info: '#8E8E93',
    border: '#E5E5EA',
    borderStrong: '#C7C7CC',
    divider: '#E5E5EA',
    muted: '#6B6B70',
  },
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, '2xl': 32, '3xl': 48 },
  radius: { sm: 6, md: 12, lg: 20, pill: 999 },
  font: { sm: 12, base: 14, lg: 16, xl: 20, '2xl': 24, '3xl': 32 },
};

export const fmtINR = (n: number) => {
  if (typeof n !== 'number' || isNaN(n)) return '₹0';
  return '₹' + Math.round(n).toLocaleString('en-IN');
};
