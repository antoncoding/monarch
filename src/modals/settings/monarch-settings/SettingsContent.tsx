'use client';

import { alignModalScrollport } from '@/components/common/Modal';
import { motion, AnimatePresence } from 'framer-motion';
import { slideVariants, slideTransition, type SlideDirection } from '@/components/common/settings-modal';
import { SettingsHeader } from './SettingsHeader';
import { TransactionPanel, DisplayPanel, FiltersPanel, PreferencesPanel, DeveloperPanel, ExperimentalPanel } from './panels';
import { CustomTagDetail, BlacklistedMarketsDetail, BlacklistedAssetsDetail, RpcDetail, ThresholdsDetail } from './details';
import type { SettingsCategory, DetailView } from './constants';

type PanelProps = {
  onNavigateToDetail?: (view: Exclude<DetailView, null>) => void;
};

const PANEL_COMPONENTS: Record<SettingsCategory, React.ComponentType<PanelProps>> = {
  transaction: TransactionPanel,
  display: DisplayPanel,
  filters: FiltersPanel,
  preferences: PreferencesPanel,
  developer: DeveloperPanel,
  experimental: ExperimentalPanel,
};

const DETAIL_COMPONENTS: Record<Exclude<DetailView, null>, React.ComponentType> = {
  'custom-tag-config': CustomTagDetail,
  'blacklisted-markets': BlacklistedMarketsDetail,
  'blacklisted-assets': BlacklistedAssetsDetail,
  'rpc-config': RpcDetail,
  'filter-thresholds': ThresholdsDetail,
};

type SettingsContentProps = {
  category: SettingsCategory;
  detailView: DetailView;
  slideDirection: SlideDirection;
  onNavigateToDetail: (view: Exclude<DetailView, null>) => void;
  onBack: () => void;
  onClose: () => void;
};

export function SettingsContent({ category, detailView, slideDirection, onNavigateToDetail, onBack, onClose }: SettingsContentProps) {
  const PanelComponent = PANEL_COMPONENTS[category];
  const DetailComponent = detailView ? DETAIL_COMPONENTS[detailView] : undefined;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <SettingsHeader
        detailView={detailView}
        onBack={onBack}
        onClose={onClose}
      />

      {/* Content area - only animate detail transitions */}
      <div className="relative flex-1 overflow-hidden">
        {DetailComponent ? (
          // Animate only when entering/exiting detail view
          <AnimatePresence
            mode="wait"
            custom={slideDirection}
          >
            <motion.div
              key={detailView}
              custom={slideDirection}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={slideTransition}
              className="monarch-scrollport modal-inset absolute inset-0 overflow-y-auto py-5"
              ref={alignModalScrollport}
            >
              <DetailComponent />
            </motion.div>
          </AnimatePresence>
        ) : (
          // No animation for category switching - instant display
          <div
            className="monarch-scrollport modal-inset absolute inset-0 overflow-y-auto py-5"
            ref={alignModalScrollport}
          >
            <PanelComponent onNavigateToDetail={onNavigateToDetail} />
          </div>
        )}
      </div>
    </div>
  );
}
