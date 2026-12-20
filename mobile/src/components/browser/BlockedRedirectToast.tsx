import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ban, ExternalLink, ShieldCheck, X } from 'lucide-react-native';

interface BlockedRedirectToastProps {
  host: string;
  hasMediaFab: boolean;
  onBlock: () => void;
  onAllow: () => void;
  onDismiss: () => void;
}

export const BlockedRedirectToast: React.FC<BlockedRedirectToastProps> = ({
  host,
  hasMediaFab,
  onBlock,
  onAllow,
  onDismiss,
}) => {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(12)).current;

  useEffect(() => {
    opacity.setValue(0);
    translateY.setValue(12);
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
      Animated.spring(translateY, { toValue: 0, tension: 170, friction: 15, useNativeDriver: true }),
    ]).start();
  }, [host, opacity, translateY]);

  return (
    <Animated.View
      style={[
        styles.wrap,
        hasMediaFab && styles.wrapWithFab,
        { opacity, transform: [{ translateY }] },
      ]}
    >
      <View style={styles.card}>
        <View style={styles.iconCircle}>
          <ShieldCheck size={16} color="#c4b5fd" />
        </View>
        <View style={styles.textCol}>
          <Text style={styles.eyebrow}>POPUP BLOCKED</Text>
          <Text style={styles.host} numberOfLines={1}>
            {host}
          </Text>
        </View>
        <TouchableOpacity onPress={onBlock} style={styles.blockBtn} activeOpacity={0.8} accessibilityLabel={`Block ${host}`}>
          <Ban size={11} color="#fecaca" />
          <Text style={styles.blockText}>Block</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onAllow} style={styles.allowBtn} activeOpacity={0.8} accessibilityLabel={`Allow ${host}`}>
          <ExternalLink size={11} color="#ede9fe" />
          <Text style={styles.allowText}>Allow</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onDismiss} style={styles.closeBtn} hitSlop={8} accessibilityLabel="Dismiss">
          <X size={13} color="#a1a1aa" />
        </TouchableOpacity>
      </View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 14,
    zIndex: 25,
  },
  wrapWithFab: {
    right: 64,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    paddingLeft: 10,
    paddingRight: 9,
    borderRadius: 16,
    backgroundColor: 'rgba(18, 16, 28, 0.94)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.36)',
    shadowColor: '#000',
    shadowOpacity: 0.48,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 9,
  },
  iconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(139, 92, 246, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  eyebrow: {
    color: '#a78bfa',
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  host: {
    color: '#fafafa',
    fontSize: 12.5,
    fontWeight: '700',
  },
  blockBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.45)',
  },
  blockText: {
    color: '#fecaca',
    fontSize: 11,
    fontWeight: '800',
  },
  allowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(139, 92, 246, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.4)',
  },
  allowText: {
    color: '#ede9fe',
    fontSize: 11,
    fontWeight: '800',
  },
  closeBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
