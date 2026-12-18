import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  AppScreen,
  Badge,
  Card,
  ErrorState,
  Icon,
  LoadingIndicator,
  MedicineThumbnailPlaceholder,
  SectionHeader,
} from '../../components';
import { useAuth } from '../../features/auth';
import { apiClient } from '../../services/api-client';
import { medicineAlternativeService } from '../../services/medicineAlternativeService';
import {
  borderRadius,
  colors,
  fontSizes,
  fontWeights,
  spacing,
  theme,
} from '../../theme';
import type { MedicineAlternativeStatus, PublicCommercialDetails, PublicMedicine } from '../../types/models';
import type { RootStackParamList } from '../../types/navigation';
import { calculateCommercialMetrics, formatBatchExpiryDate, formatScheme } from '../../utils/commercial.utils';
import {
  calculateTotalUnits,
  formatMedicinePackaging,
  formatPackagingNotation,
  getStripUnitPluralLabel,
} from '../../utils/packaging.utils';
import { CommercialDetailsModal } from '../commercial-details/CommercialDetailsModal';

type MedicineDetailsRouteProp = RouteProp<RootStackParamList, 'MedicineDetails'>;
type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

const NARROW_SCREEN_BREAKPOINT = 360;
const LARGE_FONT_SCALE_THRESHOLD = 1.25;

interface DetailFieldRowProps {
  label: string;
  children: React.ReactNode;
  stacked: boolean;
  isLast?: boolean;
  testID?: string;
}

const DetailFieldRow: React.FC<DetailFieldRowProps> = ({
  label,
  children,
  stacked,
  isLast = false,
  testID,
}) => (
  <View
    style={[styles.row, stacked && styles.rowStacked, isLast && styles.rowLast]}
    testID={testID}
  >
    <Text style={[styles.label, stacked ? styles.labelStacked : styles.labelColumn]}>
      {label}
    </Text>
    <View style={[styles.valueContainer, stacked && styles.valueContainerStacked]}>
      {children}
    </View>
  </View>
);

export const MedicineDetailsScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<MedicineDetailsRouteProp>();
  const { id } = route.params;
  const { isAdmin } = useAuth();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const isStackedLayout =
    windowWidth < NARROW_SCREEN_BREAKPOINT || fontScale > LARGE_FONT_SCALE_THRESHOLD;

  const [medicine, setMedicine] = useState<PublicMedicine | null>(null);
  const [commercialDetails, setCommercialDetails] = useState<PublicCommercialDetails | null>(null);
  const [alternativeStatus, setAlternativeStatus] = useState<MedicineAlternativeStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isCommercialModalOpen, setIsCommercialModalOpen] = useState(false);

  const isMountedRef = useRef(true);
  const fetchSeqRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const fetchMedicineDetails = useCallback(async (isRefresh = false) => {
    const seq = ++fetchSeqRef.current;
    try {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setErrorMessage(null);

      const medicinePromise = apiClient.get<{ medicine: PublicMedicine }>(`/medicines/${id}`);
      const commercialPromise = isAdmin
        ? apiClient
            .get<{ commercialDetails: PublicCommercialDetails }>(
              `/medicines/${id}/commercial-details`,
            )
            .catch(() => null)
        : Promise.resolve(null);
      const alternativePromise = medicineAlternativeService
        .getByMedicineId(id)
        .catch(() => null);

      const [medResponse, commResponse, altResponse] = await Promise.all([
        medicinePromise,
        commercialPromise,
        alternativePromise,
      ]);

      if (!isMountedRef.current || seq !== fetchSeqRef.current) return;

      if (medResponse && medResponse.medicine) {
        setMedicine(medResponse.medicine);
      } else {
        setMedicine(null);
        setErrorMessage('Medicine record not found.');
      }

      if (commResponse && commResponse.commercialDetails) {
        setCommercialDetails(commResponse.commercialDetails);
      } else {
        setCommercialDetails(null);
      }

      if (altResponse) {
        setAlternativeStatus(altResponse);
      } else {
        setAlternativeStatus(null);
      }
    } catch {
      if (!isMountedRef.current || seq !== fetchSeqRef.current) return;
      setMedicine(null);
      setErrorMessage('Unable to load medicine details. Please try again.');
    } finally {
      if (isMountedRef.current && seq === fetchSeqRef.current) {
        setIsLoading(false);
        setRefreshing(false);
      }
    }
  }, [id, isAdmin]);

  const skipInitialFocusFetchRef = React.useRef(true);

  useEffect(() => {
    skipInitialFocusFetchRef.current = true;
    void fetchMedicineDetails();
  }, [fetchMedicineDetails]);

  useEffect(() => {
    const unsubscribe = navigation.addListener?.('focus', () => {
      if (skipInitialFocusFetchRef.current) {
        skipInitialFocusFetchRef.current = false;
        return;
      }
      void fetchMedicineDetails(true);
    });
    return unsubscribe;
  }, [navigation, fetchMedicineDetails]);

  if (isLoading && !medicine) {
    return (
      <AppScreen
        headerProps={{
          title: 'Medicine Details',
          showBack: true,
          onBack: () => navigation.goBack(),
        }}
      >
        <LoadingIndicator message="Loading medicine details..." />
      </AppScreen>
    );
  }

  if (errorMessage || !medicine) {
    return (
      <AppScreen
        headerProps={{
          title: 'Medicine Details',
          showBack: true,
          onBack: () => navigation.goBack(),
        }}
      >
        <ErrorState
          title="Medicine Not Found"
          message={errorMessage || 'The requested medicine could not be loaded.'}
          onRetry={fetchMedicineDetails}
        />
      </AppScreen>
    );
  }

  const commercialMetrics = commercialDetails
    ? calculateCommercialMetrics(
        commercialDetails.purchaseRate,
        commercialDetails.mrp,
        commercialDetails.discountPercent,
        commercialDetails.scheme,
        commercialDetails.gstPercent ?? 0,
      )
    : null;

  const packagingSubtitle =
    formatMedicinePackaging(medicine) ||
    `${medicine.packQuantity} ${medicine.packUnit.toLowerCase()}`;
  const stripNotation = formatPackagingNotation(medicine.stripsPerPack, medicine.unitsPerStrip);
  const stripTotalUnits = calculateTotalUnits(medicine.stripsPerPack, medicine.unitsPerStrip);

  return (
    <AppScreen
      scrollable={false}
      headerProps={{
        title: medicine.name,
        subtitle: `${medicine.form} • ${packagingSubtitle}`,
        showBack: true,
        onBack: () => navigation.goBack(),
        rightIcon: isAdmin ? 'edit' : undefined,
        onRightPress: isAdmin
          ? () => navigation.navigate('EditMedicine', { id: medicine.id })
          : undefined,
      }}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.contentContainer}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void fetchMedicineDetails(true)}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      >
        {/* Packaging Image Hero */}
        <View style={styles.imageHeroCard}>
          {medicine.imageUrl ? (
            <Image
              source={{ uri: medicine.imageUrl }}
              style={styles.heroImage}
              resizeMode="contain"
              accessibilityLabel={`${medicine.name} packaging image`}
              testID="medicine-details-image"
            />
          ) : (
            <View style={styles.placeholderContainer}>
              <MedicineThumbnailPlaceholder width={140} height={100} />
              <Text style={styles.placeholderText}>Packaging image not provided</Text>
            </View>
          )}
        </View>

        {/* Medicine Alternative Warnings & Recommendations */}
        {alternativeStatus?.doNotUse ? (
          <View style={styles.alternativeWarningCard} testID="medicine-do-not-use-banner">
            <View style={styles.alternativeWarningHeader}>
              <View style={styles.altWarningBanBadge}>
                <Icon name="ban" size={14} color="#EF4444" />
              </View>
              <Text style={styles.altWarningTitle}>DO NOT USE — Alternatives Available</Text>
            </View>
            <Text style={styles.altWarningText}>
              This medicine is restricted. Administrators have approved the following replacements:
            </Text>

            <View style={styles.altReplacementsContainer}>
              <View style={styles.altReplacementsHeader}>
                <Icon name="checkmark-circle" size={14} color="#16A34A" />
                <Text style={styles.altReplacementsLabel}>USE INSTEAD</Text>
              </View>
              {alternativeStatus.doNotUse.alternatives.map((alt) => (
                <TouchableOpacity
                  key={alt.id}
                  style={styles.altReplacementItem}
                  onPress={() => navigation.push('MedicineDetails', { id: alt.medicine.id })}
                  testID={`replacement-link-${alt.medicine.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Switch to ${alt.medicine.name}`}
                >
                  <View style={styles.altGreenBullet} />
                  <View style={styles.altItemTextCol}>
                    <Text style={styles.altItemName}>{alt.medicine.name}</Text>
                    <Text style={styles.altItemSub}>
                      {alt.medicine.compositionText} • {alt.medicine.form}
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={14} color="#16A34A" />
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : null}

        {alternativeStatus?.isAlternativeFor && alternativeStatus.isAlternativeFor.length > 0 ? (
          <View style={styles.approvedAlternativeBanner} testID="medicine-approved-alternative-banner">
            <View style={styles.approvedAltHeader}>
              <Icon name="checkmark-circle" size={16} color="#16A34A" />
              <Text style={styles.approvedAltTitle}>Approved Alternative</Text>
            </View>
            <Text style={styles.approvedAltText}>
              Designated replacement for:{' '}
              <Text style={styles.approvedAltNames}>
                {alternativeStatus.isAlternativeFor.map((item) => item.sourceMedicineName).join(', ')}
              </Text>
            </Text>
          </View>
        ) : null}

        {/* Commercial & Pricing Details (Admin Only) */}
        {isAdmin ? (
          <View testID="medicine-details-commercial-section">
            <View style={styles.sectionHeaderRow}>
              <SectionHeader title="Commercial & Pricing Details" />
              <TouchableOpacity
                style={styles.editCommercialBtn}
                onPress={() => setIsCommercialModalOpen(true)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={commercialDetails ? 'Edit commercial rates' : 'Add commercial rates'}
                testID="edit-commercial-details-trigger"
              >
                <Icon name="tag" size={13} color={colors.primary} />
                <Text style={styles.editCommercialBtnText}>
                  {commercialDetails ? 'Edit Rates' : 'Add Rates'}
                </Text>
              </TouchableOpacity>
            </View>

            <Card style={styles.card}>
              {commercialDetails ? (
                <>
                  <DetailFieldRow
                    label="Purchase Rate"
                    stacked={isStackedLayout}
                    testID="detail-row-purchase-rate"
                  >
                    <Text style={styles.valueBold} testID="commercial-purchase-rate">
                      ₹{Number(commercialDetails.purchaseRate).toFixed(2)}
                    </Text>
                  </DetailFieldRow>

                  <DetailFieldRow
                    label="Maximum Retail Price (MRP)"
                    stacked={isStackedLayout}
                    testID="detail-row-mrp"
                  >
                    <Text style={styles.valueBold} testID="commercial-mrp">
                      ₹{Number(commercialDetails.mrp).toFixed(2)}
                    </Text>
                  </DetailFieldRow>

                  <DetailFieldRow
                    label="Discount Rate"
                    stacked={isStackedLayout}
                    testID="detail-row-discount"
                  >
                    <Text style={styles.value} testID="commercial-discount">
                      {commercialDetails.discountPercent}%
                    </Text>
                  </DetailFieldRow>

                  <DetailFieldRow
                    label="GST Rate"
                    stacked={isStackedLayout}
                    testID="detail-row-gst"
                  >
                    <Text style={styles.value} testID="commercial-gst">
                      {commercialDetails.gstPercent ?? 0}%
                    </Text>
                  </DetailFieldRow>

                  <DetailFieldRow
                    label="Trade Scheme"
                    stacked={isStackedLayout}
                    testID="detail-row-scheme"
                  >
                    <View style={styles.schemeTag}>
                      <Icon name="tag" size={12} color="#92400E" />
                      <Text style={styles.schemeTagText} testID="commercial-scheme">
                        {formatScheme(commercialDetails.scheme)}
                      </Text>
                    </View>
                  </DetailFieldRow>

                  <DetailFieldRow
                    label="Net Margin"
                    stacked={isStackedLayout}
                    isLast={!commercialDetails.batch && !commercialDetails.privateNotes}
                    testID="detail-row-margin"
                  >
                    <Text
                      style={[
                        styles.valueBold,
                        commercialMetrics && commercialMetrics.marginPercent < 0
                          ? styles.profitNegative
                          : styles.profitPositive,
                      ]}
                      testID="commercial-margin"
                    >
                      {commercialMetrics?.formattedMargin}
                    </Text>
                  </DetailFieldRow>

                  {commercialDetails.batch ? (
                    <DetailFieldRow
                      label="Current Batch"
                      stacked={isStackedLayout}
                      isLast={!commercialDetails.privateNotes}
                      testID="detail-row-batch"
                    >
                      <Text style={styles.batchValue} testID="commercial-batch-number">
                        {commercialDetails.batch.batchNumber}
                        {commercialDetails.batch.expiryDate
                          ? ` (Exp: ${formatBatchExpiryDate(commercialDetails.batch.expiryDate)})`
                          : ''}
                      </Text>
                    </DetailFieldRow>
                  ) : null}

                  {commercialDetails.privateNotes ? (
                    <DetailFieldRow
                      label="Confidential Notes"
                      stacked={isStackedLayout}
                      isLast
                      testID="detail-row-private-notes"
                    >
                      <Text style={styles.valueMonospace}>{commercialDetails.privateNotes}</Text>
                    </DetailFieldRow>
                  ) : null}

                  <View style={styles.viewBatchesRow}>
                    <TouchableOpacity
                      style={styles.viewBatchesBtn}
                      onPress={() =>
                        navigation.navigate('Deals', {
                          medicineId: medicine.id,
                          medicineName: medicine.name,
                        })
                      }
                      accessibilityRole="button"
                      accessibilityLabel="View Medicine Deals"
                      testID="view-medicine-deals-btn"
                    >
                      <Icon name="tag" size={14} color={colors.primary} />
                      <Text style={styles.viewBatchesBtnText}>View Medicine Deals</Text>
                      <Icon name="chevron-right" size={14} color={colors.primary} />
                    </TouchableOpacity>
                  </View>

                  <View style={styles.viewBatchesRow}>
                    <TouchableOpacity
                      style={styles.viewBatchesBtn}
                      onPress={() =>
                        navigation.navigate('Batches', {
                          medicineId: medicine.id,
                          medicineName: medicine.name,
                        })
                      }
                      accessibilityRole="button"
                      accessibilityLabel="View All Batches and Stock"
                      testID="view-all-batches-btn"
                    >
                      <Icon name="batches" size={14} color={colors.primary} />
                      <Text style={styles.viewBatchesBtnText}>View All Batches & Stock</Text>
                      <Icon name="chevron-right" size={14} color={colors.primary} />
                    </TouchableOpacity>
                  </View>
                </>
              ) : (
                <View style={styles.emptyCommercialBox}>
                  <Text style={styles.emptyCommercialText}>
                    No commercial pricing or trade scheme added for this medicine.
                  </Text>
                  <TouchableOpacity
                    style={styles.addRatesButton}
                    onPress={() => setIsCommercialModalOpen(true)}
                    accessibilityRole="button"
                    accessibilityLabel="Add commercial details"
                  >
                    <Text style={styles.addRatesButtonText}>+ Add Commercial Details</Text>
                  </TouchableOpacity>
                </View>
              )}
            </Card>
          </View>
        ) : null}

        {/* Overview & Identification */}
        <SectionHeader title="Product Overview" />
        <Card style={styles.card}>
          <DetailFieldRow
            label="Medicine Name"
            stacked={isStackedLayout}
            testID="detail-row-medicine-name"
          >
            <Text style={styles.valueBold} testID="medicine-details-name">
              {medicine.name}
            </Text>
          </DetailFieldRow>

          {medicine.shortDescription ? (
            <DetailFieldRow
              label="Category"
              stacked={isStackedLayout}
              testID="detail-row-category"
            >
              <Text style={styles.value}>{medicine.shortDescription}</Text>
            </DetailFieldRow>
          ) : null}

          <DetailFieldRow
            label="Dosage Form"
            stacked={isStackedLayout}
            testID="detail-row-dosage-form"
          >
            <View style={styles.badgeRow}>
              <Badge
                label={medicine.form}
                variant={medicine.form === 'TABLET' ? 'success' : 'primary'}
                testID="medicine-details-form-badge"
              />
            </View>
          </DetailFieldRow>

          <DetailFieldRow
            label="Pack Size"
            stacked={isStackedLayout}
            testID="detail-row-pack-size"
          >
            {stripNotation && stripTotalUnits !== null ? (
              <View>
                <Text style={styles.valueBold} testID="medicine-details-pack-notation">
                  {stripNotation} ({stripTotalUnits}{' '}
                  {getStripUnitPluralLabel(medicine.form, medicine.packUnit, stripTotalUnits)})
                </Text>
                <Text style={styles.batchValue} testID="medicine-details-pack-breakdown">
                  {medicine.stripsPerPack} {medicine.stripsPerPack === 1 ? 'strip' : 'strips'} ×{' '}
                  {medicine.unitsPerStrip}{' '}
                  {getStripUnitPluralLabel(medicine.form, medicine.packUnit, medicine.unitsPerStrip ?? 1)}/strip
                </Text>
              </View>
            ) : (
              <Text style={styles.value} testID="medicine-details-pack-size">
                {medicine.packQuantity} {medicine.packUnit.toLowerCase()}
              </Text>
            )}
          </DetailFieldRow>

          <DetailFieldRow
            label="Prescription"
            stacked={isStackedLayout}
            isLast={!medicine.barcode}
            testID="detail-row-prescription"
          >
            <View style={styles.badgeRow}>
              <Badge
                label={medicine.prescriptionRequired ? 'Rx Required' : 'OTC'}
                variant={medicine.prescriptionRequired ? 'warning' : 'secondary'}
                testID="medicine-details-prescription-badge"
              />
            </View>
          </DetailFieldRow>

          {medicine.barcode ? (
            <DetailFieldRow
              label="Barcode"
              stacked={isStackedLayout}
              isLast
              testID="detail-row-barcode"
            >
              <Text style={styles.valueMonospace}>{medicine.barcode}</Text>
            </DetailFieldRow>
          ) : null}
        </Card>

        {/* Composition & Manufacturer */}
        <SectionHeader title="Formulary & Production" />
        <Card style={styles.card}>
          <DetailFieldRow
            label="Composition"
            stacked={isStackedLayout}
            testID="detail-row-composition"
          >
            <Text style={styles.value} testID="medicine-details-composition">
              {medicine.composition?.displayText || 'Standard Formulation'}
            </Text>
          </DetailFieldRow>

          <DetailFieldRow
            label="Manufacturer"
            stacked={isStackedLayout}
            isLast={!medicine.mr}
            testID="detail-row-manufacturer"
          >
            <Text style={styles.value}>
              {medicine.manufacturer?.name || 'Unknown Producer'}
            </Text>
          </DetailFieldRow>

          {medicine.mr ? (
            <DetailFieldRow
              label="Medical Rep (MR)"
              stacked={isStackedLayout}
              isLast
              testID="detail-row-mr"
            >
              <Text style={styles.value}>
                {medicine.mr.name} {medicine.mr.phone ? `(${medicine.mr.phone})` : ''}
              </Text>
            </DetailFieldRow>
          ) : null}
        </Card>

        {/* Clinical & Usage Information */}
        {medicine.uses ||
        medicine.directions ||
        medicine.warnings ||
        medicine.storageInstructions ? (
          <>
            <SectionHeader title="Clinical & Safety Information" />
            <Card style={styles.card}>
              {medicine.uses ? (
                <DetailFieldRow
                  label="Indications / Uses"
                  stacked={isStackedLayout}
                  isLast={
                    !medicine.directions &&
                    !medicine.warnings &&
                    !medicine.storageInstructions
                  }
                  testID="detail-row-uses"
                >
                  <Text style={styles.value} testID="medicine-details-uses">
                    {medicine.uses}
                  </Text>
                </DetailFieldRow>
              ) : null}

              {medicine.directions ? (
                <DetailFieldRow
                  label="Directions"
                  stacked={isStackedLayout}
                  isLast={!medicine.warnings && !medicine.storageInstructions}
                  testID="detail-row-directions"
                >
                  <Text style={styles.value} testID="medicine-details-directions">
                    {medicine.directions}
                  </Text>
                </DetailFieldRow>
              ) : null}

              {medicine.warnings ? (
                <DetailFieldRow
                  label="Warnings & Precautions"
                  stacked={isStackedLayout}
                  isLast={!medicine.storageInstructions}
                  testID="detail-row-warnings"
                >
                  <Text style={styles.valueWarning} testID="medicine-details-warnings">
                    {medicine.warnings}
                  </Text>
                </DetailFieldRow>
              ) : null}

              {medicine.storageInstructions ? (
                <DetailFieldRow
                  label="Storage"
                  stacked={isStackedLayout}
                  isLast
                  testID="detail-row-storage"
                >
                  <Text style={styles.value} testID="medicine-details-storage">
                    {medicine.storageInstructions}
                  </Text>
                </DetailFieldRow>
              ) : null}
            </Card>
          </>
        ) : null}
      </ScrollView>

      {/* Commercial Details Modal */}
      {isAdmin ? (
        <CommercialDetailsModal
          visible={isCommercialModalOpen}
          medicine={medicine}
          onClose={() => setIsCommercialModalOpen(false)}
          onSuccess={(saved) => {
            setCommercialDetails(saved);
          }}
        />
      ) : null}
    </AppScreen>
  );
};

const styles = StyleSheet.create({
  contentContainer: {
    paddingBottom: spacing.xxl,
  },
  imageHeroCard: {
    backgroundColor: colors.surface,
    borderRadius: borderRadius.xl,
    padding: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    minHeight: 180,
    ...theme.shadows.sm,
  },
  heroImage: {
    width: '100%',
    height: 180,
  },
  placeholderContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
  },
  placeholderText: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    marginTop: spacing.sm,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  editCommercialBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primaryLighter,
    borderColor: colors.primaryLight,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 34,
    borderRadius: borderRadius.full,
  },
  editCommercialBtnText: {
    fontSize: 11,
    fontWeight: fontWeights.semibold,
    color: colors.primary,
  },
  card: {
    marginBottom: spacing.md,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  rowStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: spacing.xs,
  },
  rowLast: {
    borderBottomWidth: 0,
  },
  label: {
    fontSize: fontSizes.sm,
    lineHeight: 20,
    color: colors.textSecondary,
    textAlign: 'left',
  },
  labelColumn: {
    width: '38%',
    maxWidth: 156,
    flexShrink: 0,
  },
  labelStacked: {
    width: '100%',
  },
  valueContainer: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-start',
  },
  valueContainerStacked: {
    flex: 0,
    width: '100%',
    alignItems: 'flex-start',
  },
  value: {
    fontSize: fontSizes.sm,
    lineHeight: 20,
    color: colors.textPrimary,
    fontWeight: fontWeights.medium,
    textAlign: 'left',
    flexShrink: 1,
    width: '100%',
  },
  batchValue: {
    fontSize: fontSizes.sm,
    lineHeight: 20,
    color: colors.textPrimary,
    fontWeight: fontWeights.medium,
    textAlign: 'left',
    flexShrink: 1,
    width: '100%',
  },
  valueBold: {
    fontSize: fontSizes.sm,
    lineHeight: 20,
    color: colors.textPrimary,
    fontWeight: fontWeights.bold,
    textAlign: 'left',
    flexShrink: 1,
    width: '100%',
  },
  valueMonospace: {
    fontSize: fontSizes.xs,
    lineHeight: 18,
    color: colors.textSecondary,
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
    textAlign: 'left',
    flexShrink: 1,
    width: '100%',
  },
  valueWarning: {
    fontSize: fontSizes.sm,
    lineHeight: 20,
    color: colors.error,
    fontWeight: fontWeights.medium,
    textAlign: 'left',
    flexShrink: 1,
    width: '100%',
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    alignItems: 'center',
    alignSelf: 'flex-start',
  },
  schemeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: borderRadius.sm,
    maxWidth: '100%',
  },
  schemeTagText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#92400E',
  },
  profitPositive: {
    color: colors.successDark,
  },
  profitNegative: {
    color: colors.errorDark,
  },
  emptyCommercialBox: {
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  emptyCommercialText: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  addRatesButton: {
    backgroundColor: '#F0FDF4',
    borderColor: '#DCFCE7',
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: borderRadius.md,
  },
  addRatesButtonText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: colors.primary,
  },
  viewBatchesRow: {
    marginTop: spacing.xs,
    paddingTop: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E2E8F0',
  },
  viewBatchesBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  viewBatchesBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.primary,
    flex: 1,
    marginLeft: 6,
  },
  alternativeWarningCard: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FECDD3',
    borderRadius: 14,
    padding: 14,
    marginBottom: spacing.md,
  },
  alternativeWarningHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
    gap: 6,
  },
  altWarningBanBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  altWarningTitle: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#DC2626',
    letterSpacing: 0.3,
  },
  altWarningText: {
    fontSize: 12.5,
    color: '#475569',
    lineHeight: 18,
    marginBottom: 10,
  },
  altReplacementsContainer: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 10,
    padding: 10,
  },
  altReplacementsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 6,
  },
  altReplacementsLabel: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#16A34A',
    letterSpacing: 0.3,
  },
  altReplacementItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginTop: 6,
    borderWidth: 1,
    borderColor: '#DCFCE7',
  },
  altGreenBullet: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#16A34A',
    marginRight: 8,
  },
  altItemTextCol: {
    flex: 1,
  },
  altItemName: {
    fontSize: 13.5,
    fontWeight: fontWeights.semibold,
    color: '#111827',
  },
  altItemSub: {
    fontSize: 11.5,
    color: '#6B7280',
    marginTop: 1,
  },
  approvedAlternativeBanner: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 12,
    padding: 12,
    marginBottom: spacing.md,
  },
  approvedAltHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  approvedAltTitle: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#16A34A',
  },
  approvedAltText: {
    fontSize: 12.5,
    color: '#334155',
  },
  approvedAltNames: {
    fontWeight: fontWeights.bold,
    color: '#16A34A',
  },
});
