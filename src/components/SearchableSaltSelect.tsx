import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { borderRadius, colors, fontSizes, fontWeights, spacing, theme } from '../theme';
import type { PublicSalt } from '../types/models';
import { Icon } from './Icon';

export interface SelectedSaltOption {
  id: string;
  name: string;
}

export interface SearchableSaltSelectProps {
  label?: string;
  placeholder?: string;
  salts: PublicSalt[];
  selectedSaltId: string;
  selectedSaltName: string;
  onSelect: (salt: SelectedSaltOption) => void;
  onClear: () => void;
  onSearchSalts?: (query: string) => Promise<PublicSalt[]>;
  disabled?: boolean;
  size?: 'default' | 'small';
  testID?: string;
}

export const SearchableSaltSelect: React.FC<SearchableSaltSelectProps> = ({
  label,
  placeholder = 'Search salt...',
  salts,
  selectedSaltId,
  selectedSaltName,
  onSelect,
  onClear,
  onSearchSalts,
  disabled = false,
  size = 'small',
  testID = 'searchable-salt-select',
}) => {
  const isSmall = size === 'small';
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [remoteResults, setRemoteResults] = useState<PublicSalt[] | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const searchSeqRef = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, []);

  const executeRemoteSearch = useCallback(
    async (query: string) => {
      if (!onSearchSalts) return;
      const seq = ++searchSeqRef.current;
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const results = await onSearchSalts(query);
        if (!isMountedRef.current || seq !== searchSeqRef.current) return;
        setRemoteResults(Array.isArray(results) ? results : []);
      } catch (err: unknown) {
        if (!isMountedRef.current || seq !== searchSeqRef.current) return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to search salts. Please try again.';
        setErrorMessage(msg);
        setRemoteResults([]);
      } finally {
        if (isMountedRef.current && seq === searchSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [onSearchSalts],
  );

  const handleOpen = () => {
    if (disabled) return;
    setSearchQuery('');
    setRemoteResults(null);
    setErrorMessage(null);
    setIsLoading(false);
    setIsOpen(true);
  };

  const handleClose = () => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    searchSeqRef.current += 1;
    setIsOpen(false);
  };

  const handleQueryChange = (text: string) => {
    setSearchQuery(text);
    setErrorMessage(null);

    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }

    const trimmed = text.trim();
    if (!onSearchSalts) {
      return;
    }

    if (trimmed.length === 0) {
      searchSeqRef.current += 1;
      setRemoteResults(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    debounceRef.current = setTimeout(() => {
      void executeRemoteSearch(trimmed);
    }, 180);
  };

  const handleRetry = () => {
    const trimmed = searchQuery.trim();
    if (onSearchSalts && trimmed.length > 0) {
      void executeRemoteSearch(trimmed);
    }
  };

  const filteredSalts = useMemo(() => {
    const trimmed = searchQuery.trim().toLowerCase();
    const source =
      onSearchSalts && trimmed.length > 0 && remoteResults !== null
        ? remoteResults
        : salts;

    const matching = trimmed
      ? source.filter((s) => s.name.toLowerCase().includes(trimmed))
      : source;

    // Prioritize prefix matches, then alphabetical order
    return [...matching].sort((a, b) => {
      if (trimmed) {
        const aStarts = a.name.toLowerCase().startsWith(trimmed) ? 0 : 1;
        const bStarts = b.name.toLowerCase().startsWith(trimmed) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
      }
      return a.name.localeCompare(b.name);
    });
  }, [salts, remoteResults, searchQuery, onSearchSalts]);

  const handleSelectItem = (salt: PublicSalt) => {
    onSelect({ id: salt.id, name: salt.name });
    handleClose();
  };

  const handleClearSelection = () => {
    onClear();
    if (isOpen) {
      handleClose();
    }
  };

  const hasSelection = Boolean(selectedSaltId && selectedSaltName);

  return (
    <View style={styles.rootContainer}>
      {label ? <Text style={styles.label}>{label}</Text> : null}

      <View
        style={[
          styles.triggerWrapper,
          isSmall && styles.triggerSmall,
          isOpen && styles.triggerOpen,
          disabled && styles.triggerDisabled,
        ]}
      >
        <TouchableOpacity
          style={styles.triggerMain}
          onPress={handleOpen}
          activeOpacity={0.7}
          disabled={disabled}
          accessibilityRole="combobox"
          accessibilityLabel={label || placeholder}
          accessibilityState={{ expanded: isOpen, disabled }}
          testID={testID}
        >
          <Text
            style={[
              styles.triggerText,
              isSmall && styles.triggerTextSmall,
              !hasSelection && styles.placeholderText,
            ]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {hasSelection ? selectedSaltName : placeholder}
          </Text>
        </TouchableOpacity>

        {hasSelection && !disabled ? (
          <TouchableOpacity
            style={styles.clearIconBtn}
            onPress={handleClearSelection}
            accessibilityRole="button"
            accessibilityLabel="Clear selected salt"
            testID={`${testID}-clear`}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          >
            <Icon name="close" size={13} color="#64748B" />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            onPress={handleOpen}
            disabled={disabled}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel="Open salt search"
          >
            <Icon
              name="search"
              size={isSmall ? 14 : 16}
              color={disabled ? '#CBD5E1' : '#64748B'}
            />
          </TouchableOpacity>
        )}
      </View>

      <Modal
        visible={isOpen}
        transparent
        animationType="fade"
        onRequestClose={handleClose}
        statusBarTranslucent
      >
        {isOpen ? (
          <View style={styles.modalOverlay}>
            <Pressable
              style={styles.backdrop}
              onPress={handleClose}
              accessibilityRole="button"
              accessibilityLabel="Close salt search"
              testID={`${testID}-backdrop`}
            />

            <KeyboardAvoidingView
              style={styles.keyboardContainer}
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
              enabled={Platform.OS === 'ios'}
            >
              <View style={styles.sheetContainer} testID={`${testID}-modal`}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Select Salt</Text>
              <TouchableOpacity
                onPress={handleClose}
                style={styles.closeBtn}
                accessibilityRole="button"
                accessibilityLabel="Close salt picker"
                testID={`${testID}-close`}
              >
                <Icon name="close" size={18} color="#64748B" />
              </TouchableOpacity>
            </View>

            <View style={styles.searchBarRow}>
              <Icon name="search" size={16} color="#64748B" />
              <TextInput
                style={styles.searchInput}
                placeholder="Type salt name to filter..."
                placeholderTextColor="#94A3B8"
                value={searchQuery}
                onChangeText={handleQueryChange}
                autoFocus
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
                testID={`${testID}-search-input`}
              />
              {searchQuery.length > 0 ? (
                <TouchableOpacity
                  onPress={() => handleQueryChange('')}
                  style={styles.searchClearBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Clear search query"
                  testID={`${testID}-search-clear`}
                >
                  <Icon name="close" size={14} color="#64748B" />
                </TouchableOpacity>
              ) : null}
            </View>

            {hasSelection ? (
              <TouchableOpacity
                style={styles.clearSelectionRow}
                onPress={handleClearSelection}
                testID={`${testID}-clear-selection`}
                accessibilityRole="button"
                accessibilityLabel="Clear selected salt filter"
              >
                <Icon name="close" size={14} color="#EF4444" />
                <Text style={styles.clearSelectionText}>
                  Clear selection ({selectedSaltName})
                </Text>
              </TouchableOpacity>
            ) : null}

            {isLoading ? (
              <View style={styles.stateContainer} testID={`${testID}-loading`}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.stateText}>Searching salts...</Text>
              </View>
            ) : errorMessage ? (
              <View style={styles.stateContainer} testID={`${testID}-error`}>
                <Icon name="warning" size={20} color={colors.error} />
                <Text style={styles.errorText}>{errorMessage}</Text>
                <TouchableOpacity
                  style={styles.retryBtn}
                  onPress={handleRetry}
                  testID={`${testID}-retry`}
                  accessibilityRole="button"
                  accessibilityLabel="Retry salt search"
                >
                  <Text style={styles.retryBtnText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <FlatList
                data={filteredSalts}
                keyExtractor={(item) => item.id}
                style={styles.resultsList}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator
                initialNumToRender={15}
                maxToRenderPerBatch={15}
                windowSize={5}
                ListEmptyComponent={
                  <View style={styles.stateContainer} testID={`${testID}-empty`}>
                    <Text style={styles.stateText}>
                      {searchQuery.trim()
                        ? `No salts found matching "${searchQuery.trim()}"`
                        : 'No salts available'}
                    </Text>
                  </View>
                }
                renderItem={({ item }) => {
                  const isSelected = item.id === selectedSaltId;
                  return (
                    <TouchableOpacity
                      style={[
                        styles.optionRow,
                        isSelected && styles.optionRowSelected,
                      ]}
                      onPress={() => handleSelectItem(item)}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityLabel={item.name}
                      accessibilityState={{ selected: isSelected }}
                      testID={`${testID}-option-${item.id}`}
                    >
                      <Text
                        style={[
                          styles.optionText,
                          isSelected && styles.optionTextSelected,
                        ]}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                      >
                        {item.name}
                      </Text>
                      {isSelected ? (
                        <Icon name="check" size={15} color="#085444" />
                      ) : null}
                    </TouchableOpacity>
                  );
                }}
              />
            )}
              </View>
            </KeyboardAvoidingView>
          </View>
        ) : null}
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  rootContainer: {
    width: '100%',
  },
  label: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: '#0F172A',
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  triggerWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: borderRadius.md,
    paddingHorizontal: 10,
    minHeight: 42,
  },
  triggerSmall: {
    paddingHorizontal: 8,
    minHeight: 34,
  },
  triggerOpen: {
    borderColor: '#085444',
    borderWidth: 1.5,
  },
  triggerDisabled: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    opacity: 0.7,
  },
  triggerMain: {
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 6,
    marginRight: spacing.xs,
  },
  triggerText: {
    fontSize: fontSizes.sm,
    color: '#0F172A',
  },
  triggerTextSmall: {
    fontSize: fontSizes.xs,
  },
  placeholderText: {
    color: '#94A3B8',
  },
  clearIconBtn: {
    padding: 3,
    borderRadius: borderRadius.full,
    backgroundColor: '#F1F5F9',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xl,
  },
  keyboardContainer: {
    width: '100%',
    justifyContent: 'center',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  sheetContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.xl,
    maxHeight: '75%',
    minHeight: 280,
    overflow: 'hidden',
    ...theme.shadows.lg,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  sheetTitle: {
    fontSize: fontSizes.base,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
  },
  closeBtn: {
    padding: spacing.xs,
  },
  searchBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: spacing.md,
    marginVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    gap: spacing.xs,
  },
  searchInput: {
    flex: 1,
    fontSize: fontSizes.sm,
    color: colors.textPrimary,
    paddingVertical: Platform.OS === 'android' ? 8 : 10,
  },
  searchClearBtn: {
    padding: 4,
  },
  clearSelectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    backgroundColor: '#FEF2F2',
    borderBottomWidth: 1,
    borderBottomColor: '#FECACA',
  },
  clearSelectionText: {
    fontSize: fontSizes.xs,
    color: '#DC2626',
    fontWeight: fontWeights.semibold,
  },
  resultsList: {
    flexGrow: 0,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    paddingHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  optionRowSelected: {
    backgroundColor: '#F0FDF4',
  },
  optionText: {
    flex: 1,
    fontSize: fontSizes.sm,
    color: '#0F172A',
    marginRight: spacing.xs,
  },
  optionTextSelected: {
    color: '#085444',
    fontWeight: fontWeights.semibold,
  },
  stateContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  stateText: {
    fontSize: fontSizes.sm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  errorText: {
    fontSize: fontSizes.sm,
    color: colors.error,
    textAlign: 'center',
  },
  retryBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: borderRadius.md,
    backgroundColor: colors.primary,
  },
  retryBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: '#FFFFFF',
  },
});
