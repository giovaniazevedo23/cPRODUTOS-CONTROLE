import React, { useState } from 'react';
import { Download, X } from 'lucide-react';
import logo from '../assets/logo.jpg';

const STORAGE_KEY = 'geste_loja_app_banner_hidden';

export const isRunningInAndroidApp = () => {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    navigator.userAgent.includes('GESTE_ANDROID_APP') ||
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator?.standalone === true
  );
};

export const isAndroidMobileBrowser = () => {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent) && !isRunningInAndroidApp();
};

export default function AppInstallBanner() {
  const [visible, setVisible] = useState(() => {
    if (!isAndroidMobileBrowser()) return false;
    try {
      return !localStorage.getItem(STORAGE_KEY);
    } catch {
      return false;
    }
  });

  if (!visible) return null;

  const handleHide = (reason) => {
    try {
      localStorage.setItem(STORAGE_KEY, reason);
    } catch {}
    setVisible(false);
  };

  return (
    <div
      role="region"
      aria-label="Baixar aplicativo Android"
      style={{
        position: 'fixed',
        left: '12px',
        right: '12px',
        bottom: '14px',
        zIndex: 10050,
        background: '#ffffff',
        border: '1px solid rgba(15, 23, 42, 0.1)',
        borderRadius: '16px',
        padding: '12px 14px',
        boxShadow: '0 12px 32px rgba(15, 23, 42, 0.18)',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        maxWidth: '460px',
        margin: '0 auto',
      }}
    >
      <img
        src={logo}
        alt="GESTE Loja"
        style={{
          width: '42px',
          height: '42px',
          borderRadius: '10px',
          objectFit: 'cover',
          flexShrink: 0,
          boxShadow: '0 2px 8px rgba(255, 146, 28, 0.22)',
        }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: '0.92rem', color: '#1f2937', lineHeight: 1.2 }}>
          App GESTE Loja
        </div>
        <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: '2px' }}>
          Compre mais rápido pelo app Android
        </div>
      </div>
      <a
        href="/GESTE-Loja.apk"
        download="GESTE-Loja.apk"
        onClick={() => handleHide('downloaded')}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          background: 'linear-gradient(135deg, #FF921C, #f07d0a)',
          color: '#ffffff',
          textDecoration: 'none',
          padding: '8px 14px',
          borderRadius: '10px',
          fontWeight: 600,
          fontSize: '0.82rem',
          flexShrink: 0,
          boxShadow: '0 4px 12px rgba(255, 146, 28, 0.3)',
        }}
      >
        <Download size={15} />
        <span>Baixar</span>
      </a>
      <button
        type="button"
        onClick={() => handleHide('dismissed')}
        aria-label="Dispensar aviso"
        style={{
          background: '#f8fafc',
          border: '1px solid #e2e8f0',
          color: '#64748b',
          width: '30px',
          height: '30px',
          borderRadius: '8px',
          padding: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        <X size={16} />
      </button>
    </div>
  );
}
