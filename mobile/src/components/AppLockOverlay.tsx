import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Delete, Fingerprint, Lock, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { hashPin, verifyPin } from '../utils/securityLock';
import { BrandLogo } from './BrandLogo';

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
  const bioAttemptedRef = useRef(false);

  const tryBiometric = useCallback(async () => {
    const ok = await nativeBrowserBridge.authenticateBiometric(
      'Unlock Lumio',
      'Verify with fingerprint or device unlock'
    );
    if (ok) {
      setDigits('');
      setErrorMsg(null);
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
      onUnlocked();
    } else {
      setErrorMsg('Incorrect PIN');
      setDigits('');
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
      statusBarTranslucent
      onRequestClose={() => {
        if (mode === 'setup' && onCancelSetup) {
          onCancelSetup();
        }
      }}
    >
      <StatusBar hidden={false} barStyle="light-content" backgroundColor="#050814" />
      <View style={styles.overlay}>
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
          <Lock size={14} color="#38bdf8" />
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
        {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}
      </View>

      <View style={styles.keypad}>
        {KEYPAD_ROWS.map((row, rIdx) => (
          <View key={rIdx} style={styles.keyRow}>
            {row.map((num) => (
              <TouchableOpacity
                key={num}
                onPress={() => handleDigit(num)}
                style={styles.keyBtn}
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
            <Fingerprint size={24} color="#38bdf8" />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => handleDigit('0')}
            style={styles.keyBtn}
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
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1100,
    backgroundColor: '#050814',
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
    backgroundColor: '#0b1124',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.42)',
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
    borderColor: 'rgba(148,163,184,0.34)',
    backgroundColor: 'transparent',
  },
  dotFilled: {
    backgroundColor: '#22d3ee',
    borderColor: '#7dd3fc',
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
    backgroundColor: '#0b1124',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.2)',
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
