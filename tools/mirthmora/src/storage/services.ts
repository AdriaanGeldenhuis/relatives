import type { GameAction } from '../core/types';
import type { GameRun, Settings } from './types';

export interface VersionedCatalog<T> {
  version: string;
  data: T;
}

/** Transport contracts for a future online release. Local play uses PlayerStore directly. */
export interface AuthenticationService {
  signIn(): Promise<{ playerId: string; expiresAt: string }>;
  signOut(): Promise<void>;
}

export interface CloudSaveService {
  getPersonalProgress(): Promise<{ revision: string; runs: GameRun[]; settings: Settings }>;
  uploadPersonalProgress(expectedRevision: string, data: { runs: GameRun[]; settings: Settings }): Promise<string>;
}

export interface CompetitionService {
  startSeededSession(eventId: string): Promise<{ sessionId: string; rulesVersion: string; contentVersion: string; seed: number }>;
  submitActions(sessionId: string, actions: readonly GameAction[]): Promise<{ verifiedScore: number; settlementId: string }>;
  leaderboard(eventId: string, cursor?: string): Promise<{
    entries: { playerId: string; displayName: string; verifiedScore: number }[];
    nextCursor?: string;
  }>;
  inviteFriend(eventId: string, playerId: string): Promise<void>;
  joinTeam(teamId: string): Promise<void>;
  leaveTeam(): Promise<void>;
}

export interface RemoteCatalogService<TLevelPack, TEvent, TEconomy> {
  levelPack(packId: string): Promise<VersionedCatalog<TLevelPack>>;
  events(): Promise<VersionedCatalog<TEvent[]>>;
  economy(): Promise<VersionedCatalog<TEconomy>>;
}

export interface CommerceService {
  verifyPurchase(receipt: { platform: 'ios' | 'android' | 'web'; proof: string }): Promise<{ settlementId: string }>;
  verifyOptionalReward(proof: string): Promise<{ settlementId: string }>;
}

export interface AnalyticsService<Event> {
  submitConsentedEvents(events: readonly Event[]): Promise<void>;
}
