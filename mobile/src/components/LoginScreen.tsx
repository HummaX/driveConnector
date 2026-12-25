import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Eye, EyeOff, Globe, Lock, User } from 'lucide-react-native';
import { UserSession } from '../types';
import { api } from '../services/api';
import { getServerUrl, setServerUrl } from '../services/serverConfig';
import { FONTS } from '../theme/typography';
import { BrandLogo } from './BrandLogo';
import { LinearFade } from './ui/LinearFade';

const LOGIN_FADE_COLORS = ['rgba(134,239,172,0.2)', 'rgba(34,197,94,0.1)', 'rgba(9,10,11,0)'] as const;
const LOGIN_FADE_STYLE = { bottom: undefined, height: 340 } as const;

interface LoginScreenProps {
  onSuccess: (user: UserSession) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [focusedField, setFocusedField] = useState<'username' | 'password' | 'server' | null>(null);
  const [serverOpen, setServerOpen] = useState(false);
  const [serverInput, setServerInput] = useState(() => getServerUrl());
  const passwordInputRef = useRef<TextInput>(null);

  const handleSubmit = async () => {
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setErrorMsg('Enter both your username and password.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const cleanServer = serverInput.trim();
      if (cleanServer && cleanServer !== getServerUrl()) {
        await setServerUrl(cleanServer);
      }
      const user = await api.login(cleanUser, password);
      onSuccess(user);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Incorrect username or password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <LinearFade colors={LOGIN_FADE_COLORS} style={LOGIN_FADE_STYLE} />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.card}>
          <View style={styles.brandHeader}>
            <View style={styles.logoRow}>
              <View style={styles.logoWrap}>
                <BrandLogo size={24} />
              </View>
              <View>
                <Text style={styles.brandEyebrow}>LUMIO ATELIER</Text>
                <Text style={styles.brandName}>Private Cinema</Text>
              </View>
            </View>
            <Text style={styles.title}>Step into your studio</Text>
            <Text style={styles.subtitle}>
              Stream full-bitrate media, manage Google Drive, and sync offline playback across every screen.
            </Text>
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Username</Text>
            <View style={[styles.inputRow, focusedField === 'username' && styles.inputRowFocused]}>
              <User size={15} color={focusedField === 'username' ? '#86efac' : '#64748b'} />
              <TextInput
                value={username}
                onChangeText={setUsername}
                onFocus={() => setFocusedField('username')}
                onBlur={() => setFocusedField((prev) => (prev === 'username' ? null : prev))}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="username"
                autoComplete="username"
                placeholder="Enter your username"
                placeholderTextColor="#52525b"
                style={styles.input}
                returnKeyType="next"
                onSubmitEditing={() => passwordInputRef.current?.focus()}
              />
            </View>
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Password</Text>
            <View style={[styles.inputRow, focusedField === 'password' && styles.inputRowFocused]}>
              <Lock size={15} color={focusedField === 'password' ? '#86efac' : '#64748b'} />
              <TextInput
                ref={passwordInputRef}
                value={password}
                onChangeText={setPassword}
                onFocus={() => setFocusedField('password')}
                onBlur={() => setFocusedField((prev) => (prev === 'password' ? null : prev))}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="password"
                autoComplete="password"
                placeholder="Enter your password"
                placeholderTextColor="#52525b"
                style={styles.input}
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
              />
              <TouchableOpacity
                onPress={() => setShowPassword((prev) => !prev)}
                hitSlop={8}
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? (
                  <EyeOff size={16} color="#a1a1aa" />
                ) : (
                  <Eye size={16} color="#a1a1aa" />
                )}
              </TouchableOpacity>
            </View>
          </View>

          {errorMsg ? (
            <View style={styles.errBox}>
              <Text style={styles.errText}>{errorMsg}</Text>
            </View>
          ) : null}

          <TouchableOpacity
            onPress={handleSubmit}
            disabled={submitting}
            style={[styles.submitBtn, submitting && { opacity: 0.6 }]}
          >
            {submitting ? (
              <ActivityIndicator size="small" color="#090a0b" />
            ) : (
              <Text style={styles.submitText}>Enter Lumio</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setServerOpen((v) => !v)}
            style={styles.serverToggleBtn}
          >
            <Globe size={12} color="#71717a" />
            <Text style={styles.serverToggleText} numberOfLines={1}>
              {serverOpen ? 'Hide server URL' : `Server: ${getServerUrl().replace(/^https?:\/\//, '')}`}
            </Text>
          </TouchableOpacity>

          {serverOpen && (
            <View style={styles.field}>
              <Text style={styles.label}>Server URL</Text>
              <View style={[styles.inputRow, focusedField === 'server' && styles.inputRowFocused]}>
                <Globe size={15} color={focusedField === 'server' ? '#86efac' : '#64748b'} />
                <TextInput
                  value={serverInput}
                  onChangeText={setServerInput}
                  onFocus={() => setFocusedField('server')}
                  onBlur={() => setFocusedField((prev) => (prev === 'server' ? null : prev))}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="https://app.driveconnector.site"
                  placeholderTextColor="#52525b"
                  style={styles.input}
                />
              </View>
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#090a0b',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  card: {
    gap: 18,
  },
  brandHeader: { gap: 10, marginBottom: 8 },
  logoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 },
  logoWrap: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: 'rgba(74,222,128,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(134,239,172,0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandEyebrow: { color: '#86efac', fontSize: 10, fontFamily: FONTS.extrabold, letterSpacing: 1.8 },
  brandName: { color: '#cbd5e1', fontSize: 13, fontFamily: FONTS.semibold, marginTop: 1 },
  title: { color: '#f8fafc', fontSize: 32, fontFamily: FONTS.extrabold, letterSpacing: -0.9 },
  subtitle: { color: '#94a3b8', fontSize: 13.5, fontFamily: FONTS.regular, lineHeight: 20 },
  field: { gap: 7 },
  label: { color: '#cbd5e1', fontSize: 12, fontFamily: FONTS.semibold, letterSpacing: 0.2 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#121416',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 16,
    height: 54,
  },
  inputRowFocused: {
    borderColor: '#86efac',
    backgroundColor: '#0e1730',
  },
  input: { flex: 1, color: '#f8fafc', fontSize: 14.5, fontFamily: FONTS.medium },
  errBox: {
    backgroundColor: 'rgba(244,63,94,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.42)',
    borderRadius: 14,
    padding: 12,
  },
  errText: { color: '#fecdd3', fontSize: 12.5 },
  submitBtn: {
    height: 54,
    borderRadius: 999,
    backgroundColor: '#86efac',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  submitText: { color: '#090a0b', fontSize: 15, fontFamily: FONTS.extrabold },
  serverToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingTop: 2,
  },
  serverToggleText: { color: '#94a3b8', fontSize: 11, fontWeight: '600' },
});
