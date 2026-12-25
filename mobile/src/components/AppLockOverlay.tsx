import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Delete, Fingerprint, Lock, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { hashPin, verifyPin } from '../utils/securityLock';
import { BrandLogo } from './BrandLogo';

const PIN_LOCKOUT_KEY = 'cc_pin_lockout_v1';

interface AppLockOverlayProps {
  visible: boolean;
  mode: 'unlock' | 'setup';
  expectedPinHash?: string;
  biometricEnabled?: boolean;
  onUnlocked: () => void;
  onPinCreated?: (pinHash: string) => void;
  onCancelSetup?: () => void;
}

const PIN_LEN = 4;
const KEYPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
];

export const AppLockOverlay: React.FC<AppLockOverlayProps> = ({
  visible,
  mode,
  expectedPinHash = '',
  biometricEnabled = true,
  onUnlocked,
  onPinCreated,
  onCancelSetup,
}) => {
  const insets = useSafeAreaInsets();
  const [digits, setDigits] = useState('');
  const [firstPin, setFirstPin] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bioAvailable, setBioAvailable] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutUntil, setLockoutUntil] = useState(0);
  const [lockoutSecsLeft, setLockoutSecsLeft] = useState(0);
  const bioAttemptedRef = useRef(false);

  useEffect(() => {
    if (!lockoutUntil) {
      setLockoutSecsLeft(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((lockoutUntil - Date.now()) / 1000));
      setLockoutSecsLeft(rem);
      if (rem <= 0) {
        setLockoutUntil(0);
        setErrorMsg(null);
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [lockoutUntil]);

  const persistLockout = useCallback((fails: number, until: number) => {
    AsyncStorage.setItem(PIN_LOCKOUT_KEY, JSON.stringify({ fails, until })).catch(() => {});
  }, []);

  useEffect(() => {
    if (!visible || mode !== 'unlock') return;
    let active = true;
    AsyncStorage.getItem(PIN_LOCKOUT_KEY)
      .then((raw) => {
        if (!active || !raw) return;
        try {
          const parsed = JSON.parse(raw) as { fails?: number; until?: number };
          const fails = Math.max(0, Number(parsed.fails || 0));
          const until = Number(parsed.until || 0);
          setFailedAttempts(fails);
          if (until > Date.now()) {
            setLockoutUntil(until);
          }
        } catch {}
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [visible, mode]);

  const tryBiometric = useCallback(async () => {
    const ok = await nativeBrowserBridge.authenticateBiometric(
      'Unlock Lumio',
      'Verify with fingerprint or device unlock'
    );
    if (ok) {
      setDigits('');
      setErrorMsg(null);
      setFailedAttempts(0);
      setLockoutUntil(0);
      AsyncStorage.removeItem(PIN_LOCKOUT_KEY).catch(() => {});
      onUnlocked();
    }
  }, [onUnlocked]);

  useEffect(() => {
    if (!visible) {
      setDigits('');
      setFirstPin(null);
      setErrorMsg(null);
      bioAttemptedRef.current = false;
      return;
    }
    let active = true;
    if (mode === 'unlock') {
      nativeBrowserBridge.canUseBiometrics().then((avail) => {
        if (!active) return;
        setBioAvailable(avail);
        if (avail && biometricEnabled && !bioAttemptedRef.current) {
          bioAttemptedRef.current = true;
          tryBiometric();
        }
      });
    } else {
      setBioAvailable(false);
    }
    return () => {
      active = false;
    };
  }, [visible, mode, biometricEnabled, tryBiometric]);

  const handleDigit = (d: string) => {
    if (mode === 'unlock' && lockoutUntil > Date.now()) return;
    if (digits.length >= PIN_LEN) return;
    const next = digits + d;
    setDigits(next);
    setErrorMsg(null);

    if (next.length < PIN_LEN) return;

    if (mode === 'setup') {
      if (firstPin === null) {
        setFirstPin(next);
        setDigits('');
        return;
      }
      if (next !== firstPin) {
        setErrorMsg('PINs did not match — try again');
        setFirstPin(null);
        setDigits('');
        return;
      }
      const hashed = hashPin(next);
      setDigits('');
      setFirstPin(null);
      onPinCreated?.(hashed);
      return;
    }

    if (verifyPin(next, expectedPinHash)) {
      setDigits('');
      setErrorMsg(null);
      setFailedAttempts(0);
      setLockoutUntil(0);
      AsyncStorage.removeItem(PIN_LOCKOUT_KEY).catch(() => {});
      onUnlocked();
    } else {
      const nextFails = failedAttempts + 1;
      setFailedAttempts(nextFails);
      setDigits('');
      if (nextFails >= 5) {
        const cooldownSecs = nextFails >= 11 ? 300 : nextFails >= 8 ? 120 : 30;
        const until = Date.now() + cooldownSecs * 1000;
        setLockoutUntil(until);
        persistLockout(nextFails, until);
        setErrorMsg(`Too many attempts — wait ${cooldownSecs}s`);
      } else {
        persistLockout(nextFails, 0);
        setErrorMsg(`Incorrect PIN (${5 - nextFails} left)`);
      }
    }
  };

  if (!visible) return null;

  const title =
    mode === 'setup'
      ? firstPin === null
        ? 'Create 4-Digit PIN'
        : 'Confirm Your PIN'
      : 'Lumio Locked';
  const subtitle =
    mode === 'setup'
      ? firstPin === null
        ? 'Enter a 4-digit PIN to lock app access'
        : 'Re-enter the same PIN to confirm'
      : 'Enter PIN or use biometric unlock';

  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="none"
      presentationStyle="fullScreen"
      statusBarTranslucent={false}
      onRequestClose={() => {
        if (mode === 'setup' && onCancelSetup) {
          onCancelSetup();
        }
      }}
    >
      <StatusBar hidden={false} barStyle="light-content" backgroundColor="#090a0b" />
      <ScrollView
        style={styles.overlayScroll}
        contentContainerStyle={[
          styles.overlay,
          { paddingTop: Math.max(insets.top + 16, 28), paddingBottom: Math.max(insets.bottom + 20, 28) },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
      {mode === 'setup' && onCancelSetup ? (
        <TouchableOpacity
          onPress={onCancelSetup}
          style={[styles.cancelBtn, { top: Math.max(insets.top + 10, 22) }]}
          hitSlop={10}
        >
          <X size={20} color="#94a3b8" />
        </TouchableOpacity>
      ) : null}

      <View style={styles.brandBlock}>
        <View style={styles.logoCard}>
          <BrandLogo size={38} />
        </View>
        <View style={styles.titleRow}>
          <Lock size={14} color="#e5e7eb" />
          <Text style={styles.title}>{title}</Text>
        </View>
        <Text style={styles.subtitle}>{subtitle}</Text>
      </View>

      <View style={styles.dotsRow}>
        {Array.from({ length: PIN_LEN }).map((_, i) => (
          <View
            key={i}
            style={[
              styles.dot,
              i < digits.length && styles.dotFilled,
              Boolean(errorMsg) && styles.dotError,
            ]}
          />
        ))}
      </View>

      <View style={styles.errorSlot}>
        {lockoutSecsLeft > 0 ? (
          <Text style={styles.errorText}>{`Too many attempts — try again in ${lockoutSecsLeft}s`}</Text>
        ) : errorMsg ? (
          <Text style={styles.errorText}>{errorMsg}</Text>
        ) : null}
      </View>

      <View style={styles.keypad}>
        {KEYPAD_ROWS.map((row, rIdx) => (
          <View key={rIdx} style={styles.keyRow}>
            {row.map((num) => (
              <TouchableOpacity
                key={num}
                onPress={() => handleDigit(num)}
                disabled={lockoutSecsLeft > 0}
                style={[styles.keyBtn, lockoutSecsLeft > 0 && { opacity: 0.35 }]}
                activeOpacity={0.7}
              >
                <Text style={styles.keyText}>{num}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ))}
        <View style={styles.keyRow}>
          <TouchableOpacity
            onPress={() => {
              if (mode === 'unlock' && bioAvailable && biometricEnabled) {
                tryBiometric();
              }
            }}
            disabled={!(mode === 'unlock' && bioAvailable && biometricEnabled)}
            style={[
              styles.keyBtn,
              styles.keyBtnMuted,
              !(mode === 'unlock' && bioAvailable && biometricEnabled) && { opacity: 0.2 },
            ]}
          >
            <Fingerprint size={24} color="#e5e7eb" />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => handleDigit('0')}
            disabled={lockoutSecsLeft > 0}
            style={[styles.keyBtn, lockoutSecsLeft > 0 && { opacity: 0.35 }]}
            activeOpacity={0.7}
          >
            <Text style={styles.keyText}>0</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => {
              setDigits((d) => d.slice(0, -1));
              setErrorMsg(null);
            }}
            style={[styles.keyBtn, styles.keyBtnMuted]}
            activeOpacity={0.7}
          >
            <Delete size={22} color="#e4e4e7" />
          </TouchableOpacity>
        </View>
      </View>
      </ScrollView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlayScroll: {
    flex: 1,
    backgroundColor: '#090a0b',
  },
  overlay: {
    flexGrow: 1,
    backgroundColor: '#090a0b',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 18,
  },
  cancelBtn: {
    position: 'absolute',
    top: 22,
    right: 22,
    padding: 8,
  },
  brandBlock: {
    alignItems: 'center',
    gap: 8,
  },
  logoCard: {
    width: 68,
    height: 68,
    borderRadius: 20,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.42)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    color: '#f8fafc',
    fontSize: 19,
    fontWeight: '800',
  },
  subtitle: {
    color: '#94a3b8',
    fontSize: 12.5,
  },
  dotsRow: {
    flexDirection: 'row',
    gap: 16,
    marginTop: 6,
  },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.34)',
    backgroundColor: 'transparent',
  },
  dotFilled: {
    backgroundColor: '#38bdf8',
    borderColor: '#f3f4f6',
  },
  dotError: {
    borderColor: '#fb7185',
  },
  errorSlot: {
    height: 18,
    justifyContent: 'center',
  },
  errorText: {
    color: '#fecdd3',
    fontSize: 12,
    fontWeight: '600',
  },
  keypad: {
    gap: 14,
    marginTop: 4,
  },
  keyRow: {
    flexDirection: 'row',
    gap: 20,
  },
  keyBtn: {
    width: 70,
    height: 70,
    borderRadius: 35,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyBtnMuted: {
    backgroundColor: 'rgba(15,23,48,0.55)',
  },
  keyText: {
    color: '#f8fafc',
    fontSize: 24,
    fontWeight: '700',
  },
});
