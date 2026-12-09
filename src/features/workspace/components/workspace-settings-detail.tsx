import { sessionCache } from '../../../utils/session-cache'
import { Suspense, lazy, useRef, useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Image01 } from '../../../components/icon/image-01'
import { Plus } from '../../../components/icon/plus'
import { Spinner } from '../../../components/spinner'
import { TopBar } from '../../../components/top-bar'
import { useSession } from '../../../contexts/session-context'
import { useToast } from '../../../contexts/toast-context'
// Each tab is its own chunk, fetched the first time it is opened. The Workspace tab (the one
// Settings opens on) therefore renders without waiting for the brand guide editor, brand kit,
// campaign guides, notes, skill learning or Mia style code.
const AgencyBrandTab = lazy(() => import('./agency-brand-tab').then((m) => ({ default: m.AgencyBrandTab })))
const SkillLearningPage = lazy(() =>
  import('./skill-learning-page').then((m) => ({ default: m.SkillLearningPage }))
)
/**
 * Last-seen alert settings per workspace. Without this the WhatsApp switch renders "Off"
 * for a moment on every visit — including for workspaces where it is On — because the
 * fetch starts from null. A wrong answer shown confidently is worse than a spinner.
 */
const ALERTS_CACHE = sessionCache<WorkspaceAlertSettings>('alerts') // survives a refresh in this tab

const MiaStyleTab = lazy(() => import('./mia-style-tab').then((m) => ({ default: m.MiaStyleTab })))

// A placeholder in the shape of a settings tab, not a spinner (19 Nov 2026).
const TabFallback = () => (
  <div className="flex flex-col gap-3 py-2" aria-busy="true">
    <Skeleton className="h-5 w-40 rounded" />
    <Skeleton className="h-28 w-full rounded-xl" />
    <Skeleton className="h-16 w-full rounded-xl" />
  </div>
)
import {
  uploadWorkspaceLogo,
  deleteWorkspaceLogo,
  uploadOneLogo,
  removeOneLogo,
  fetchWorkspaceDetails,
  updateWorkspaceWebsiteUrl,
  updateWorkspaceFramework,
} from '../services/workspace-service'
import {
  fetchWorkspaceAlertSettings,
  updateWorkspaceAlertsEnabled,
  updateMySubscription,
  sendTestAlert,
} from '../../whatsapp-alerts/whatsapp-alert-service'
import type { WorkspaceAlertSettings } from '../../whatsapp-alerts/types'
import { normalizeWhatsAppNumber } from '../../whatsapp-alerts/normalize-number'
import { CreateInviteModal } from './create-invite-modal'
import { DeleteWorkspaceModal } from './delete-workspace-modal'
import { RenameWorkspaceModal } from './rename-workspace-modal'
import { WorkspaceMembersPanel } from './workspace-members-panel'
import { WebsiteReadCard } from './website-read-card'
import { BasicWorkspaceSettings } from './basic-workspace-settings'
import { BasicBrandTab } from './basic-brand-tab'
import { HelpContent } from '../../shell/components/help-content'
import { WhatsAppNumberCard } from './whatsapp-number-card'
import { StaffCard } from './staff-card'
import { useFeature } from '../hooks/use-features'
import { CreativeWatchCard } from './creative-watch-card'
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '../../../components/segmented-control'
import { useTheme } from '../../../contexts/theme-context'
import { Monitor01 } from '../../../components/icon/monitor-01'
import { Sun } from '../../../components/icon/sun'
import { Moon01 } from '../../../components/icon/moon-01'
import type { WorkspacePersonRow } from '../utils/workspace-settings'
import type { Workspace } from '../types'
import { useExperience } from '../hooks/use-experience'
import { OldCampaignsTab } from './old-campaigns-tab'
import { Skeleton } from '../../../components/skeleton'
import { AgencyMiaTab } from './agency-mia-tab'
import { AgencyWorkspaceTab } from './agency-workspace-tab'

type SettingsTab =
  | 'members'
  | 'brand'
  | 'help'
  | 'brandkit'
  | 'campaigns'
  | 'notes'
  | 'whatsapp'
  | 'skills'
  | 'mia'
  | 'oldcampaigns'

interface WorkspaceSettingsDetailProps {
  canManage: boolean
  isOwner: boolean
  workspace: Workspace
  error: string | null
  loading: boolean
  people: WorkspacePersonRow[]
  onBack: () => void
  showCreateInviteModal: boolean
  createdInviteLink: string | null
  createdInviteEmail: string | null
  inviteRole: string
  inviteEmail: string
  isLinkInvite: boolean
  creatingInvite: boolean
  copySuccess: boolean
  isCreateInviteDisabled: boolean
  onOpenCreateInviteModal: () => void
  onCloseCreateInviteModal: () => void
  onInviteTypeChange: (isLinkInvite: boolean) => void
  onInviteEmailChange: (value: string) => void
  onInviteRoleChange: (role: string) => void
  onCreateInvite: () => void
  onCopyInvite: (inviteLink: string) => void
  onCompleteInviteFlow: () => void
  onRevokeInvite: (inviteId: string) => void
  onUpdateRole: (userId: string, role: string) => void
  onTransferOwnership: (userId: string) => void
  onRemoveMember: (userId: string) => void
  showRenameModal: boolean
  onOpenRenameModal: () => void
  onCloseRenameModal: () => void
  onRenameWorkspace: (newName: string) => Promise<boolean>
  renaming: boolean
  showDeleteModal: boolean
  onOpenDeleteModal: () => void
  onCloseDeleteModal: () => void
  onDeleteWorkspace: () => Promise<boolean>
  onLeaveWorkspace?: () => Promise<boolean>
}

export const WorkspaceSettingsDetail = ({
  canManage,
  isOwner,
  workspace,
  error,
  loading,
  people,
  onBack,
  showCreateInviteModal,
  createdInviteLink,
  createdInviteEmail,
  inviteRole,
  inviteEmail,
  isLinkInvite,
  creatingInvite,
  copySuccess,
  isCreateInviteDisabled,
  onOpenCreateInviteModal,
  onCloseCreateInviteModal,
  onInviteTypeChange,
  onInviteEmailChange,
  onInviteRoleChange,
  onCreateInvite,
  onCopyInvite,
  onCompleteInviteFlow,
  onRevokeInvite,
  onUpdateRole,
  onTransferOwnership,
  onRemoveMember,
  showRenameModal,
  onOpenRenameModal,
  onCloseRenameModal,
  onRenameWorkspace,
  renaming,
  showDeleteModal,
  onOpenDeleteModal,
  onCloseDeleteModal,
  onDeleteWorkspace,
  onLeaveWorkspace,
}: WorkspaceSettingsDetailProps) => {
  // Non-managers (analyst/viewer) get a read-only view limited to the guide tabs.
  // Basic keeps Settings short: Workspace · Brand Guide · Brand Kit · WhatsApp · Mia.
  const navigate = useNavigate()
  const { isBasic } = useExperience()
  // Deleting the only Basic profile deletes the account too (the modal says so).
  const { availableWorkspaces } = useSession()
  const workspaceCount = availableWorkspaces.length
  const { theme, setTheme } = useTheme()
  const themeOptions: Array<SegmentedControlOption<typeof theme>> = [
    { value: 'system', label: 'Auto', icon: <Monitor01 size={16} /> },
    { value: 'light', label: 'Light', icon: <Sun size={16} /> },
    { value: 'dark', label: 'Dark', icon: <Moon01 size={16} /> },
  ]
  // Help sits here rather than as its own row in the menu. Brand, Workspace settings, Help
  // and the theme switch were four separate doors to one idea; Settings is the door and
  // these are the rooms.
  // Agency clean-up (19 Nov 2026): Campaign Guides removed (a guide is attached per campaign in
  // the builder), Rules folded into the Mia tab, the old Campaigns pages moved here as
  // "Old campaigns". Basic is unchanged.
  // 20 Nov 2026 (Josh): old campaigns are listed once, under the builder board; the
  // Settings tab is gone (its component stays). ?tab=oldcampaigns lands on Workspace.
  const agencyTail: SettingsTab[] = ['help']
  const visibleTabs: SettingsTab[] = canManage
    ? isBasic
      ? ['brand', 'members', 'help']
      : ['members', 'brand', 'mia', ...agencyTail]
    : // Non-managers get the Workspace/Members tab too (30 Sep 2026): it is where Leave, their
      // own WhatsApp number and the theme live, and without it they could reach none of them.
      isBasic
      ? ['brand', 'members', 'help']
      : ['members', 'brand', 'mia', ...agencyTail]
  // The tab lives in the URL (?tab=brand) so a refresh or a shared link lands on the same tab,
  // and the breadcrumb can name it.
  const [searchParams, setSearchParams] = useSearchParams()
  const initialTab = ((): SettingsTab => {
    const t = searchParams.get('tab') as SettingsTab | null
    const ok: SettingsTab[] = [
      'members',
      'brand',
      'brandkit',
      'campaigns',
      'notes',
      'whatsapp',
      'skills',
      'mia',
      'help',
      'oldcampaigns',
    ]
    // Agency: old links land somewhere real. ?tab=notes (Rules) is inside Mia now; Campaign
    // Guides is gone; a tab this person can't see opens Members.
    if (!isBasic) {
      if (t === 'notes') return 'mia'
      if (t === 'brandkit') return 'brand' // Brand Kit is inside Brand since 19 Nov
      // WhatsApp Alerts moved into Mia, Skill Learning off the tabs (19 Nov; its code stays)
      if (t === 'whatsapp' || t === 'skills') return 'mia'
      return t && visibleTabs.includes(t) ? t : 'members'
    }
    // Basic lands only on a tab it can see: ?tab=campaigns used to mount the campaign
    // guides for a Basic owner, which the API now refuses (30 Sep 2026).
    const wanted = t && ok.includes(t) && (!isBasic || visibleTabs.includes(t)) ? t : null
    // Basic has no Mia tab any more; an old ?tab=mia link lands on Workspace, where her
    // style now lives, rather than on a tab that renders nothing.
    if (wanted === 'mia' && isBasic) return canManage ? 'members' : 'brand'
    return wanted ?? (canManage ? 'members' : 'brand')
  })()
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab)
  // Tabs stay mounted once visited (hidden, not unmounted): each one used to refetch and
  // show a spinner on every switch. Members and Notes only looked instant because their
  // data was cached elsewhere.
  const [visited, setVisited] = useState<Set<SettingsTab>>(() => new Set<SettingsTab>([initialTab]))

  // The tab was only ever read from the URL on first mount, so tapping "My brand" in the
  // workspace menu while already on Settings changed the address bar and nothing else.
  // The URL is the source of truth; follow it whenever it moves.
  useEffect(() => {
    if (initialTab !== activeTab) {
      setActiveTab(initialTab)
      setVisited((v) => (v.has(initialTab) ? v : new Set(v).add(initialTab)))
    }
    // initialTab is derived from searchParams, so this runs on every URL change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab])
  // One labeller, and it names every tab explicitly. There used to be two — this one, and
  // a second chain inlined in the tab bar below — with different fallbacks: 'Mia' here and
  // 'WhatsApp Alerts' there. So a new tab was labelled two different things depending on
  // where you read it, and the Help tab came out as "WhatsApp Alerts" in the bar. A Record
  // means a tab added to the union without a label fails to compile instead of guessing.
  const TAB_LABELS: Record<SettingsTab, string> = {
    members: 'Workspace',
    brand: 'Brand',
    brandkit: 'Brand Kit',
    campaigns: 'Campaign Guides',
    notes: 'Rules',
    skills: 'Skill Learning',
    whatsapp: 'WhatsApp Alerts',
    mia: 'Mia',
    help: 'Help',
    oldcampaigns: 'Old campaigns',
  }
  const tabLabel = (tab: SettingsTab): string => TAB_LABELS[tab]
  const selectTab = (tab: SettingsTab) => {
    setActiveTab(tab)
    setSearchParams(
      (p) => {
        const next = new URLSearchParams(p)
        next.set('tab', tab)
        return next
      },
      { replace: true }
    )
    setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab)))
  }
  const { sessionId, refreshWorkspaces } = useSession()
  const staffOn = useFeature('staff_whatsapp')
  const { showToast } = useToast()
  const [logoUrl, setLogoUrl] = useState<string | null>(workspace.logo_url ?? null)
  // A logo that arrived another way (a website read fills an empty one) shows without a reload.
  useEffect(() => {
    if (workspace.logo_url && !logoUrl) setLogoUrl(workspace.logo_url.includes('?') ? workspace.logo_url : `${workspace.logo_url}?v=${Date.now()}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.logo_url])
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const [logoError, setLogoError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Website URL (GSC property)
  const [websiteUrl, setWebsiteUrl] = useState<string>('')
  const [websiteUrlInput, setWebsiteUrlInput] = useState<string>('')
  const [editingWebsite, setEditingWebsite] = useState(false)
  const [savingWebsite, setSavingWebsite] = useState(false)
  const [websiteError, setWebsiteError] = useState<string | null>(null)

  // Campaign-builder framework: 'race' (Reach/Act/Convert/Engage) | 'generic'
  // (Awareness/Consideration/Conversion/Retention)
  const [framework, setFramework] = useState<'race' | 'generic'>('race')
  const [savingFramework, setSavingFramework] = useState(false)


  useEffect(() => {
    if (!sessionId || !canManage) return
    fetchWorkspaceDetails(sessionId, workspace.tenant_id)
      .then((d) => {
        setWebsiteUrl(d.website_url || '')
        setWebsiteUrlInput(d.website_url || '')
        setFramework(d.active_framework || 'race')
      })
      .catch(() => showToast('error', "Couldn't load your workspace settings. Please try again."))
  }, [sessionId, workspace.tenant_id, canManage, showToast])

  const handleChangeFramework = async (next: 'race' | 'generic') => {
    if (!sessionId || savingFramework || next === framework) return
    const prev = framework
    setFramework(next) // optimistic
    setSavingFramework(true)
    try {
      await updateWorkspaceFramework(sessionId, workspace.tenant_id, next)
      showToast('success', 'Framework saved', 2500)
    } catch {
      setFramework(prev) // revert on failure
      showToast('error', "Couldn't change the framework")
    } finally {
      setSavingFramework(false)
    }
  }

  const handleSaveWebsite = async () => {
    if (!sessionId || savingWebsite) return
    setSavingWebsite(true)
    setWebsiteError(null)
    try {
      await updateWorkspaceWebsiteUrl(sessionId, workspace.tenant_id, websiteUrlInput.trim())
      setWebsiteUrl(websiteUrlInput.trim())
      setEditingWebsite(false)
    } catch (e) {
      setWebsiteError(e instanceof Error ? e.message : 'Failed to save')
    } finally {
      setSavingWebsite(false)
    }
  }

  // The agency Workspace tab passes the address itself (19 Nov 2026). True when saved.
  const saveWebsiteUrl = async (url: string): Promise<boolean> => {
    if (!sessionId || savingWebsite) return false
    setSavingWebsite(true)
    setWebsiteError(null)
    try {
      await updateWorkspaceWebsiteUrl(sessionId, workspace.tenant_id, url)
      setWebsiteUrl(url)
      setWebsiteUrlInput(url)
      showToast('success', 'Website saved', 2500)
      return true
    } catch (e) {
      setWebsiteError(e instanceof Error ? e.message : 'Failed to save')
      return false
    } finally {
      setSavingWebsite(false)
    }
  }

  // WhatsApp alerts tab state
  const [alertSettings, setAlertSettings] = useState<WorkspaceAlertSettings | null>(
    () => ALERTS_CACHE.get(workspace.tenant_id) ?? null
  )
  const [alertSettingsLoading, setAlertSettingsLoading] = useState(false)
  const [alertSettingsError, setAlertSettingsError] = useState<string | null>(null)
  const [myWaNumber, setMyWaNumber] = useState('')
  const [mySubscribed, setMySubscribed] = useState(false)
  const [savingSubscription, setSavingSubscription] = useState(false)
  const [subscriptionSaved, setSubscriptionSaved] = useState(false)
  const [togglingWorkspace, setTogglingWorkspace] = useState(false)
  const [sendingTest, setSendingTest] = useState(false)
  const [testSentTo, setTestSentTo] = useState<string | null>(null)
  const [removingSubscription, setRemovingSubscription] = useState(false)
  const [saveToAll, setSaveToAll] = useState(false)

  const loadAlertSettings = (showSpinner = false) => {
    if (!sessionId) return
    if (showSpinner) setAlertSettingsLoading(true)
    setAlertSettingsError(null)
    fetchWorkspaceAlertSettings(sessionId, workspace.tenant_id)
      .then((s) => {
        ALERTS_CACHE.set(workspace.tenant_id, s)
        setAlertSettings(s)
        const me = s.members.find((m) => m.is_current_user)
        if (me) {
          setMyWaNumber(me.whatsapp_number || '')
          setMySubscribed(me.whatsapp_alerts_subscribed)
        }
      })
      .catch(() => setAlertSettingsError('Failed to load alert settings.'))
      .finally(() => {
        if (showSpinner) setAlertSettingsLoading(false)
      })
  }

  // One fetch per workspace per mount. Tracked in a ref rather than by reading
  // alertSettings in the deps: the effect writes that state, so depending on it would
  // re-run the effect on its own result, forever.
  const alertsFetchedFor = useRef<string | null>(null)
  useEffect(() => {
    // Basic shows WhatsApp on the Workspace tab; Team and Agency have their own tab.
    // Agency: alerts live in the Mia tab since 19 Nov.
    const wantsAlerts =
      activeTab === 'whatsapp' || (activeTab === 'members' && isBasic) || (activeTab === 'mia' && !isBasic)
    if (!wantsAlerts || !sessionId) return
    if (alertsFetchedFor.current === workspace.tenant_id) return
    alertsFetchedFor.current = workspace.tenant_id
    // With a cached value already on screen, refresh behind it; otherwise show the spinner.
    loadAlertSettings(!ALERTS_CACHE.has(workspace.tenant_id))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadAlertSettings is not memoised
  }, [activeTab, sessionId, workspace.tenant_id, isBasic])

  const handleToggleWorkspaceAlerts = async (enabled: boolean) => {
    if (!sessionId || togglingWorkspace) return
    setTogglingWorkspace(true)
    try {
      await updateWorkspaceAlertsEnabled(sessionId, workspace.tenant_id, enabled)
      setAlertSettings((prev) => (prev ? { ...prev, whatsapp_alerts_enabled: enabled } : prev))
    } catch {
      setAlertSettingsError('Failed to update workspace setting.')
    } finally {
      setTogglingWorkspace(false)
    }
  }

  const handleSaveSubscription = async () => {
    if (!sessionId || savingSubscription) return
    setSavingSubscription(true)
    setSubscriptionSaved(false)
    try {
      // Normalize to E.164 (e.g. 0711644526 / +0711644526 -> +27711644526) so Twilio accepts it.
      const normalized = myWaNumber ? normalizeWhatsAppNumber(myWaNumber) : ''
      if (normalized !== myWaNumber) setMyWaNumber(normalized)
      await updateMySubscription(sessionId, {
        whatsapp_number: normalized || undefined,
        subscribed: mySubscribed,
        all_workspaces: saveToAll,
        tenant_id: workspace.tenant_id,
      })
      setSubscriptionSaved(true)
      showToast('success', 'Alerts saved', 2500)
      setTimeout(() => setSubscriptionSaved(false), 3000)
      loadAlertSettings()
    } catch {
      setAlertSettingsError('Failed to save subscription.')
    } finally {
      setSavingSubscription(false)
    }
  }

  const handleRemoveSubscription = async () => {
    if (!sessionId || removingSubscription) return
    setRemovingSubscription(true)
    try {
      await updateMySubscription(sessionId, { whatsapp_number: undefined, subscribed: false, tenant_id: workspace.tenant_id })
      setMyWaNumber('')
      setMySubscribed(false)
      loadAlertSettings()
    } catch {
      setAlertSettingsError('Failed to remove subscription.')
    } finally {
      setRemovingSubscription(false)
    }
  }

  const handleSendTest = async () => {
    if (!sessionId || sendingTest) return
    setSendingTest(true)
    setTestSentTo(null)
    try {
      const res = await sendTestAlert(sessionId)
      setTestSentTo(res.sent_to)
      setTimeout(() => setTestSentTo(null), 6000)
    } catch (e) {
      setAlertSettingsError(e instanceof Error ? e.message : 'Failed to send test message.')
    } finally {
      setSendingTest(false)
    }
  }

  const handleLogoUpload = async (file: File) => {
    if (!sessionId) return
    setUploadingLogo(true)
    setLogoError(null)
    try {
      // Basic has one logo: on posts and next to the name in Mia (Settings clean-up, 30 Oct 2026).
      const url = isBasic
        ? await uploadOneLogo(sessionId, workspace.tenant_id, file)
        : await uploadWorkspaceLogo(sessionId, workspace.tenant_id, file)
      setLogoUrl(url)
      await refreshWorkspaces()
    } catch (e) {
      setLogoError(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      setUploadingLogo(false)
    }
  }

  const handleLogoRemove = async () => {
    if (!sessionId) return
    setUploadingLogo(true)
    setLogoError(null)
    try {
      if (isBasic) await removeOneLogo(sessionId, workspace.tenant_id)
      else await deleteWorkspaceLogo(sessionId, workspace.tenant_id)
      setLogoUrl(null)
      await refreshWorkspaces()
    } catch (e) {
      setLogoError(e instanceof Error ? e.message : 'Remove failed')
    } finally {
      setUploadingLogo(false)
    }
  }

  // Invite, members, staff and the Mia folder. Full plans show them at the top of the tab;
  // Basic shows them as "Your team", under the business (Settings clean-up, 30 Oct 2026).
  const teamBlock = (
    <>
      {/* Basic can invite people too. It is one workspace, not one person — a sole
          owner who takes on a bookkeeper should not have to change experience to
          let them in. Inviting does not change the experience; it only adds a
          member (see suggest_experience: the shape is read once, at sign-up). */}
      {canManage && (
        <button
          onClick={onOpenCreateInviteModal}
          className={
            isBasic
              ? 'w-full py-2.5 px-4 border border-primary text-secondary rounded-xl paragraph-sm flex items-center justify-center gap-2 hover:bg-tertiary transition-colors mb-3'
              : 'w-full py-3 px-4 bg-brand-solid text-primary-onbrand rounded-xl subheading-md flex items-center justify-center gap-2 hover:bg-brand-solid-hover transition-colors mb-4'
          }
        >
          <Plus size={20} />
          Invite Member
        </button>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Spinner size="md" variant="dark" />
        </div>
      ) : (
        <WorkspaceMembersPanel
          people={people}
          onUpdateRole={onUpdateRole}
          onTransferOwnership={onTransferOwnership}
          onRemoveMember={onRemoveMember}
          onCopyInvite={onCopyInvite}
          onRevokeInvite={onRevokeInvite}
        />
      )}

      {/* Staff on WhatsApp (Oct 2026): the people with no login who send Mia photos.
          Owner/admin only, and only where the feature is on for the workspace. */}
      {isBasic && canManage && staffOn && sessionId && (
        <div className="mt-4">
          <StaffCard sessionId={sessionId} tenantId={workspace.tenant_id} />
        </div>
      )}

      {/* The Mia folder (22 Oct 2026): Basic has no WhatsApp settings tab, so the team's
          shared Drive folder sits here, with the team it belongs to. */}
      {canManage && isBasic && sessionId && (
        <div className="mt-4">
          <CreativeWatchCard sessionId={sessionId} tenantId={workspace.tenant_id} />
        </div>
      )}
    </>
  )

  return (
    <div className="w-full h-dvh bg-primary flex flex-col overflow-hidden">
      <TopBar
        title={isBasic ? 'Workspace settings' : 'Settings'}
        onBack={onBack}
        className="border-b border-tertiary"
        breadcrumbs={
          isBasic
            ? [
                { label: 'Home', to: '/home' },
                { label: 'Workspace settings', to: '/settings/workspace' },
                { label: tabLabel(activeTab) },
              ]
            : // Settings are always the open client workspace's (Josh, 19 Nov): no list step.
              [
                { label: 'Home', to: '/home' },
                { label: 'Settings', to: '/settings/workspace' },
                { label: tabLabel(activeTab) },
              ]
        }
      />

      {/* Tab strip */}
      {/* Fits a phone without scrolling (fresh-eyes pass, 20 Nov 2026: "Help" was cut to "H").
          overflow-y-hidden: sideways scroll made the tabs' 1px underline overhang show a second,
          up-down scrollbar at the right edge (click-through 20 Nov). */}
      <div className="flex border-b border-tertiary px-2 sm:px-4 overflow-x-auto overflow-y-hidden">
        {visibleTabs.map((tab) => (
          <button
            key={tab}
            onClick={() => selectTab(tab)}
            className={[
              'px-3 sm:px-4 py-3 paragraph-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap',
              activeTab === tab
                ? 'border-brand-solid text-brand-solid'
                : 'border-transparent text-secondary hover:text-primary',
            ].join(' ')}
          >
            {tabLabel(tab)}
          </button>
        ))}
      </div>

      <div
        className={`flex-1 overflow-y-auto min-h-0 px-4 py-4 max-w-3xl mx-auto w-full${isBasic ? ' settings-canvas' : ''}`}
      >
        {/* Any active member can send Mia photos on WhatsApp — it's their own number, not a
            workspace setting, so it doesn't belong behind the owner/admin gate below. Before
            this, an invited member (Sean into Lesley's Basic test, 23 Sep) had no way at all
            to add their number: the card lived only inside the owner/admin-only sections for
            every tier. Owners/admins already have the fuller card further down; this is only
            for everyone else. */}
        {/* Basic only (19 Nov): sending Mia photos on WhatsApp is not an agency feature. */}
        {isBasic && !canManage && activeTab === 'members' && (
          <div className="mb-4 bg-secondary rounded-xl border border-tertiary">
            <WhatsAppNumberCard sessionId={sessionId} mode={isBasic ? 'full' : 'confirm'} />
          </div>
        )}

        {/* Mia tab, agency (19 Nov: Rules, reply style and WhatsApp alerts in one, clean). */}
        {visited.has('mia') && !isBasic && (
          <div className={activeTab === 'mia' ? (isBasic ? undefined : 'mia-fade-in') : 'hidden'}>
            <AgencyMiaTab
              sessionId={sessionId}
              tenantId={workspace.tenant_id}
              canManage={canManage}
              alerts={alertSettings}
              alertsLoading={alertSettingsLoading}
              alertsError={alertSettingsError}
              myNumber={myWaNumber}
              onMyNumberChange={setMyWaNumber}
              mySubscribed={mySubscribed}
              onMySubscribedChange={setMySubscribed}
              onSaveMine={() => void handleSaveSubscription()}
              savingMine={savingSubscription}
              savedMine={subscriptionSaved}
              onToggleWorkspace={(on) => void handleToggleWorkspaceAlerts(on)}
              togglingWorkspace={togglingWorkspace}
              onSendTest={() => void handleSendTest()}
              sendingTest={sendingTest}
              testSentTo={testSentTo}
            />
          </div>
        )}

        {/* Campaign alerts. Agency: below Rules and reply style in the Mia tab (19 Nov 2026),
            for every member (their own switch); the workspace switch and the member list for
            owners and admins. Kept as the WhatsApp Alerts tab's body for any other tier. */}
        {visited.has('whatsapp') && (
          <div className={activeTab === 'whatsapp' ? (isBasic ? undefined : 'mia-fade-in') : 'hidden'}>
            <div className="space-y-6">
              {alertSettingsError && (
                <div className="p-3 bg-error-primary border border-error-subtle rounded-lg">
                  <p className="paragraph-sm text-error">{alertSettingsError}</p>
                </div>
              )}

              {alertSettingsLoading ? (
                <div className="flex items-center justify-center py-12">
                  <Spinner size="md" variant="dark" />
                </div>
              ) : alertSettings ? (
                <>
                  {/* Workspace-level toggle (owner/admin only) */}
                  {canManage && (
                    <div className="p-4 bg-secondary rounded-xl border border-tertiary">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="subheading-md text-primary">
                            Enable alerts for this workspace
                          </p>
                          <p className="paragraph-sm text-tertiary mt-0.5">
                            When enabled, opted-in members receive WhatsApp messages when campaign
                            KPIs fall behind target for 3+ days.
                          </p>
                        </div>
                        <button
                          onClick={() =>
                            handleToggleWorkspaceAlerts(!alertSettings.whatsapp_alerts_enabled)
                          }
                          disabled={togglingWorkspace}
                          className={[
                            'relative shrink-0 w-11 h-6 rounded-full transition-colors disabled:opacity-50',
                            alertSettings.whatsapp_alerts_enabled
                              ? 'bg-brand-solid'
                              : 'bg-quaternary',
                          ].join(' ')}
                        >
                          <span
                            className={[
                              'absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform',
                              alertSettings.whatsapp_alerts_enabled ? 'translate-x-5' : '',
                            ].join(' ')}
                          />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* My subscription */}
                  <div className="p-4 bg-secondary rounded-xl border border-tertiary space-y-4">
                    <div>
                      <p className="subheading-md text-primary">My WhatsApp Alerts</p>
                      <p className="paragraph-sm text-tertiary mt-0.5">
                        Add your number to receive campaign alerts on WhatsApp.
                      </p>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <label className="paragraph-sm text-secondary block mb-1.5">
                          WhatsApp number (with country code)
                        </label>
                        <input
                          type="tel"
                          value={myWaNumber}
                          onChange={(e) => setMyWaNumber(e.target.value)}
                          placeholder="+27 82 123 4567"
                          className="w-full px-3 py-2.5 bg-primary border border-primary rounded-lg paragraph-sm text-primary placeholder:text-quaternary focus:outline-none focus:border-brand-solid"
                        />
                      </div>

                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={mySubscribed}
                          onChange={(e) => setMySubscribed(e.target.checked)}
                          className="w-4 h-4 rounded accent-brand-solid"
                        />
                        <span className="paragraph-sm text-primary">Receive WhatsApp alerts</span>
                      </label>

                      {!isBasic && (
                        <label className="flex items-center gap-3 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={saveToAll}
                            onChange={(e) => setSaveToAll(e.target.checked)}
                            className="w-4 h-4 rounded accent-brand-solid"
                          />
                          <span className="paragraph-sm text-secondary">
                            Save to all my workspaces
                          </span>
                        </label>
                      )}

                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          onClick={handleSaveSubscription}
                          disabled={savingSubscription}
                          className="px-4 py-2 bg-brand-solid text-primary-onbrand rounded-lg subheading-md hover:bg-brand-solid-hover transition-colors disabled:opacity-50"
                        >
                          {savingSubscription ? 'Saving…' : subscriptionSaved ? 'Saved!' : 'Save'}
                        </button>
                        {(myWaNumber || mySubscribed) && (
                          <button
                            onClick={handleRemoveSubscription}
                            disabled={removingSubscription}
                            className="px-4 py-2 border border-error-subtle text-error rounded-lg subheading-md hover:bg-error-primary transition-colors disabled:opacity-50"
                          >
                            {removingSubscription ? 'Removing…' : 'Remove'}
                          </button>
                        )}
                        {mySubscribed && myWaNumber && (
                          <button
                            onClick={handleSendTest}
                            disabled={sendingTest}
                            className="px-4 py-2 border border-primary text-secondary rounded-lg subheading-md hover:bg-tertiary transition-colors disabled:opacity-50"
                          >
                            {sendingTest
                              ? 'Sending…'
                              : testSentTo
                                ? `Sent to ${testSentTo}`
                                : 'Send test message'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Proving the number, for the photo flow. Separate from the alerts
                      controls above on purpose: alerts are outbound and have never needed
                      proof, so confirming is an extra step on a number already saved,
                      never a gate in front of receiving alerts. */}
                  {/* Basic only on agency's settings (19 Nov): sending Mia photos is a Basic thing. */}
                  {isBasic && (
                    <div className="p-4 bg-secondary rounded-xl border border-tertiary">
                      <WhatsAppNumberCard sessionId={sessionId} mode="confirm" />
                    </div>
                  )}

                  {/* The loop's two workspace-level controls (docs2/CONTINUOUS_CREATIVE_LOOP_ANALYSIS.md
                      steps 4 and 5): how often this workspace posts, and a client folder Mia
                      watches for new creative. Owners and admins only — both end in posts. */}
                  {canManage && (
                    <>
                      <CreativeWatchCard sessionId={sessionId} tenantId={workspace.tenant_id} />
                    </>
                  )}

                  {/* Member overview (admin/owner only) */}
                  {canManage && alertSettings.members.length > 0 && (
                    <div>
                      <p className="subheading-md text-primary mb-3">Member Subscriptions</p>
                      <div className="space-y-2">
                        {alertSettings.members.map((m) => (
                          <div
                            key={m.user_id}
                            className="flex items-center justify-between px-4 py-3 bg-secondary rounded-lg border border-tertiary"
                          >
                            <div>
                              <p className="paragraph-sm text-primary">
                                {m.is_current_user ? 'You' : m.name || m.email || m.user_id}
                                <span className="ml-2 text-quaternary">({m.role})</span>
                              </p>
                              {m.whatsapp_number && (
                                <p className="paragraph-sm text-tertiary">{m.whatsapp_number}</p>
                              )}
                            </div>
                            <span
                              className={[
                                'px-2 py-0.5 rounded-full paragraph-sm',
                                m.whatsapp_alerts_subscribed && !m.whatsapp_unconfirmed
                                  ? 'bg-success-subtle text-success'
                                  : 'bg-tertiary text-quaternary',
                              ].join(' ')}
                            >
                              {/* Alerts go only to a number confirmed with a code. */}
                              {!m.whatsapp_alerts_subscribed
                                ? 'Not subscribed'
                                : m.whatsapp_unconfirmed
                                  ? 'Not confirmed'
                                  : 'Opted in'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        )}

        {/* Brand Guide tab */}
        {visited.has('brand') && (
          <div className={activeTab === 'brand' ? (isBasic ? undefined : 'mia-fade-in') : 'hidden'}>
            <Suspense fallback={<TabFallback />}>
              {isBasic ? (
                /* Basic Brand (Settings clean-up, 30 Oct 2026): their look first, where Mia
                   learns it (brand guide, fonts, website), then how she writes. The full
                   field list is gone from Basic: an owner never needed it. */
                <BasicBrandTab
                  sessionId={sessionId ?? ''}
                  tenantId={workspace.tenant_id}
                  canManage={canManage}
                  workspaceName={workspace.name}
                  workspaceLogoUrl={logoUrl}
                  websiteUrl={websiteUrl}
                  onWebsiteSaved={(url) => {
                    setWebsiteUrl(url)
                    setWebsiteUrlInput(url)
                  }}
                  onLookChanged={() => void refreshWorkspaces()}
                />
              ) : (
                /* Agency (19 Nov 2026): one Brand page, the guide as pages, then the look,
                   then what Mia knows in closed groups. Replaces Brand Guide + Brand Kit. */
                <AgencyBrandTab
                  sessionId={sessionId}
                  tenantId={workspace.tenant_id}
                  canManage={canManage}
                />
              )}
            </Suspense>
          </div>
        )}


        {/* Old campaigns: made before the new builder, off the sidebar since 19 Nov. */}
        {visited.has('oldcampaigns') && (
          <div className={activeTab === 'oldcampaigns' ? (isBasic ? undefined : 'mia-fade-in') : 'hidden'}>
            <OldCampaignsTab tenantId={workspace.tenant_id} />
          </div>
        )}

        {/* Skill Learning tab */}
        {visited.has('skills') && (
          <div className={activeTab === 'skills' ? (isBasic ? undefined : 'mia-fade-in') : 'hidden'}>
            <Suspense fallback={<TabFallback />}>
              <SkillLearningPage sessionId={sessionId} tenantId={workspace.tenant_id} />
            </Suspense>
          </div>
        )}



        {/* Help tab. Same body as the /help route — the mobile menu used to carry Help as
            its own row, which made Settings one of four doors instead of the door. */}
        {visited.has('help') && (
          <div className={activeTab === 'help' ? (isBasic ? undefined : 'mia-fade-in') : 'hidden'}>
            <HelpContent />
          </div>
        )}

        {/* Workspace tab, agency (19 Nov 2026): details, then people in a closed list. */}
        {visited.has('members') && !isBasic && (
          <div className={activeTab === 'members' ? (isBasic ? undefined : 'mia-fade-in') : 'hidden'}>
            <AgencyWorkspaceTab
              workspace={workspace}
              canManage={canManage}
              isOwner={isOwner}
              error={error}
              loading={loading}
              people={people}
              onOpenCreateInviteModal={onOpenCreateInviteModal}
              onUpdateRole={onUpdateRole}
              onTransferOwnership={onTransferOwnership}
              onRemoveMember={onRemoveMember}
              onCopyInvite={onCopyInvite}
              onRevokeInvite={onRevokeInvite}
              onOpenRenameModal={onOpenRenameModal}
              onOpenDeleteModal={onOpenDeleteModal}
              onLeaveWorkspace={onLeaveWorkspace}
              websiteUrl={websiteUrl}
              onSaveWebsite={saveWebsiteUrl}
              savingWebsite={savingWebsite}
              websiteError={websiteError}
              framework={framework}
              onChangeFramework={(fw) => void handleChangeFramework(fw)}
              savingFramework={savingFramework}
              logoUrl={logoUrl}
              uploadingLogo={uploadingLogo}
              logoError={logoError}
              onUploadLogo={(f) => void handleLogoUpload(f)}
              onRemoveLogo={() => void handleLogoRemove()}
            />
          </div>
        )}

        {/* Members tab (Basic) */}
        {visited.has('members') && isBasic && (
          <div className={activeTab === 'members' ? (isBasic ? undefined : 'mia-fade-in') : 'hidden'}>
            <>
              {error && (
                <div className="mb-4 p-3 bg-error-primary border border-error-subtle rounded-lg">
                  <p className="paragraph-sm text-error">{error}</p>
                </div>
              )}

              {!(isBasic && canManage) && teamBlock}

              {/* Workspace Settings - Owner and Admin */}
              {canManage && (
                <div className={isBasic ? '' : 'mt-8 pt-6 border-t border-tertiary'}>
                  {!isBasic && <h3 className="subheading-md text-primary mb-2">Workspace</h3>}

                  {isBasic ? (
                    <>
                    <BasicWorkspaceSettings
                      sessionId={sessionId ?? ''}
                      tenantId={workspace.tenant_id}
                      workspaceName={workspace.name}
                      canManage={canManage}
                      isOwner={isOwner}
                      connectedPlatforms={workspace.connected_platforms ?? []}
                      onOpenConnections={() => navigate('/integrations?from=settings')}
                      onRename={onOpenRenameModal}
                      logoUrl={logoUrl}
                      uploadingLogo={uploadingLogo}
                      logoError={logoError}
                      onUploadLogo={handleLogoUpload}
                      onRemoveLogo={handleLogoRemove}
                      teamSlot={teamBlock}
                      whatsappMessagesSlot={
                        <div className="border-t border-tertiary pt-2 mt-1">
                                              <div className="flex items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="paragraph-sm text-primary">Messages from Mia</p>
                            <p className="paragraph-xs text-quaternary">
                              {alertSettings?.whatsapp_alerts_enabled
                                ? 'On · Mia messages you when something needs you'
                                : 'Off · Mia can message you when something needs you'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const next = !alertSettings?.whatsapp_alerts_enabled
                              void handleToggleWorkspaceAlerts(next)
                              setMySubscribed(next)
                            }}
                            disabled={togglingWorkspace || !alertSettings}
                            aria-label="Toggle WhatsApp messages"
                            className={`relative shrink-0 w-9 h-5 rounded-full transition-colors disabled:opacity-50 ${
                              alertSettings?.whatsapp_alerts_enabled
                                ? 'bg-utility-success-600'
                                : 'bg-quaternary'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                alertSettings?.whatsapp_alerts_enabled ? 'translate-x-4' : ''
                              }`}
                            />
                          </button>
                        </div>
                        {alertSettingsError && (
                          <p className="paragraph-xs text-error">{alertSettingsError}</p>
                        )}
                        </div>
                      }
                      miaStyleSection={
                        <Suspense fallback={<TabFallback />}>
                          <MiaStyleTab
                            sessionId={sessionId}
                            tenantId={workspace.tenant_id}
                            canManage={canManage}
                          />
                        </Suspense>
                      }
                      appearanceSlot={
                        /* Basic used to be the one experience without a theme control in
                           Settings — its theme lived in the workspace menu, which no longer
                           carries it. Passed in as a slot so it sits above Delete. */
                        <div className="flex items-center justify-between gap-3 px-3 py-2">
                          <div>
                            <p className="paragraph-sm text-primary">Theme</p>
                            <p className="paragraph-xs text-quaternary">
                              Light, dark or follow your device
                            </p>
                          </div>
                          <div className="w-[13.5rem] shrink-0">
                            <SegmentedControl
                              options={themeOptions}
                              value={theme}
                              onChange={setTheme}
                              fullWidth
                            />
                          </div>
                        </div>
                      }
                      onDelete={onOpenDeleteModal}
                    />
                    </>
                  ) : (
                    <>
                      {/* Rename */}
                      <div className="flex items-center justify-between p-3 bg-secondary rounded-lg mb-3">
                        <div>
                          <p className="subheading-md text-primary">{workspace.name}</p>
                          <p className="paragraph-sm text-quaternary">Workspace name</p>
                        </div>
                        <button
                          onClick={onOpenRenameModal}
                          className="px-3 py-1.5 border border-primary rounded-lg paragraph-sm text-secondary hover:bg-tertiary transition-colors"
                        >
                          Rename
                        </button>
                      </div>

                      {/* Website: Basic reads the site into the brand kit; Team/Agency just store the URL */}
                      {isBasic ? (
                        <WebsiteReadCard
                          sessionId={sessionId ?? ''}
                          tenantId={workspace.tenant_id}
                          websiteUrl={websiteUrl}
                          canManage={canManage}
                          onOpenBrandKit={() => selectTab('brandkit')}
                          onWebsiteSaved={(url) => {
                            setWebsiteUrl(url)
                            setWebsiteUrlInput(url)
                          }}
                        />
                      ) : (
                        <div className="p-3 bg-secondary rounded-lg mb-3">
                          {editingWebsite ? (
                            <div>
                              <input
                                type="url"
                                value={websiteUrlInput}
                                onChange={(e) => setWebsiteUrlInput(e.target.value)}
                                placeholder="https://www.example.com"
                                autoFocus
                                onKeyDown={(e) => e.key === 'Enter' && handleSaveWebsite()}
                                className="w-full px-3 py-1.5 bg-primary border border-primary rounded-lg paragraph-sm text-primary placeholder:text-quaternary focus:outline-none focus:border-brand-solid mb-2"
                              />
                              {websiteError && (
                                <p className="paragraph-sm text-error mb-2">{websiteError}</p>
                              )}
                              <div className="flex gap-2">
                                <button
                                  onClick={() => {
                                    setEditingWebsite(false)
                                    setWebsiteUrlInput(websiteUrl)
                                    setWebsiteError(null)
                                  }}
                                  className="px-3 py-1.5 border border-primary rounded-lg paragraph-sm text-secondary hover:bg-tertiary transition-colors"
                                >
                                  Cancel
                                </button>
                                <button
                                  onClick={handleSaveWebsite}
                                  disabled={savingWebsite}
                                  className="px-3 py-1.5 bg-brand-solid text-primary-onbrand rounded-lg paragraph-sm hover:bg-brand-solid-hover transition-colors disabled:opacity-50"
                                >
                                  {savingWebsite ? 'Saving…' : 'Save'}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between">
                              <div>
                                <p className="subheading-md text-primary">
                                  {websiteUrl || 'Not set'}
                                </p>
                                <p className="paragraph-sm text-quaternary">
                                  {isBasic
                                    ? 'Your website — Mia reads it to learn your voice and details'
                                    : 'Client website (for Search Console)'}
                                </p>
                              </div>
                              <button
                                onClick={() => setEditingWebsite(true)}
                                className="px-3 py-1.5 border border-primary rounded-lg paragraph-sm text-secondary hover:bg-tertiary transition-colors"
                              >
                                {websiteUrl ? 'Edit' : 'Set'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Campaign builder framework — Basic never builds campaigns */}
                      {!isBasic && (
                        <div className="p-3 bg-secondary rounded-lg mb-3">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <p className="subheading-md text-primary">Campaign framework</p>
                              <p className="paragraph-sm text-quaternary">
                                {framework === 'race'
                                  ? 'RACE — Reach / Act / Convert / Engage'
                                  : 'Generic — Awareness / Consideration / Conversion / Retention'}
                              </p>
                            </div>
                            <div className="flex rounded-lg border border-primary overflow-hidden shrink-0">
                              {(['race', 'generic'] as const).map((fw) => (
                                <button
                                  key={fw}
                                  onClick={() => handleChangeFramework(fw)}
                                  disabled={savingFramework || !canManage}
                                  className={`px-3 py-1.5 paragraph-sm transition-colors disabled:opacity-50 ${
                                    framework === fw
                                      ? 'bg-brand-solid text-primary-onbrand'
                                      : 'bg-primary text-secondary hover:bg-tertiary'
                                  }`}
                                >
                                  {fw === 'race' ? 'RACE' : 'Generic'}
                                </button>
                              ))}
                            </div>
                          </div>
                          <p className="paragraph-sm text-quaternary mt-2">
                            Controls the phases Mia uses when building campaigns for this workspace.
                            Existing campaigns are unaffected.
                          </p>
                        </div>
                      )}

                      {/* Logo */}
                      <div className="p-3 bg-secondary rounded-lg mb-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-lg overflow-hidden bg-tertiary flex items-center justify-center shrink-0">
                              {logoUrl ? (
                                <img
                                  src={logoUrl}
                                  alt="Workspace logo"
                                  className="w-full h-full object-contain p-1.5"
                                />
                              ) : (
                                <Image01 size={20} className="text-quaternary" />
                              )}
                            </div>
                            <div>
                              <p className="subheading-md text-primary">Logo</p>
                              <p className="paragraph-sm text-quaternary">SVG or PNG, max 500 KB</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {logoUrl && (
                              <button
                                onClick={handleLogoRemove}
                                disabled={uploadingLogo}
                                className="px-3 py-1.5 border border-primary rounded-lg paragraph-sm text-error hover:bg-error-primary transition-colors disabled:opacity-50"
                              >
                                Remove
                              </button>
                            )}
                            <button
                              onClick={() => fileInputRef.current?.click()}
                              disabled={uploadingLogo}
                              className="px-3 py-1.5 border border-primary rounded-lg paragraph-sm text-secondary hover:bg-tertiary transition-colors disabled:opacity-50"
                            >
                              {uploadingLogo ? 'Uploading…' : logoUrl ? 'Replace' : 'Upload'}
                            </button>
                          </div>
                        </div>
                        {logoError && <p className="paragraph-sm text-error mt-2">{logoError}</p>}
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/svg+xml,image/png,image/webp,image/jpeg"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0]
                            if (file) handleLogoUpload(file)
                            e.target.value = ''
                          }}
                        />
                      </div>
                      {/* Appearance, for everyone. It used to be withheld from Basic on the
                          grounds that its theme lived in the workspace menu — which meant
                          light/dark was the one setting not in Settings. */}
                      <div className="flex items-center justify-between gap-3 p-3 bg-secondary rounded-lg mb-3">
                        <div>
                          <p className="subheading-md text-primary">Appearance</p>
                          {!isBasic && (
                            <p className="paragraph-sm text-quaternary">
                              Light, dark or follow your device
                            </p>
                          )}
                        </div>
                        <div className="w-[13.5rem] shrink-0">
                          <SegmentedControl
                            options={themeOptions}
                            value={theme}
                            onChange={setTheme}
                            fullWidth
                          />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Danger Zone - Owner Only */}
              {isOwner && !isBasic && (
                <div className="mt-8 pt-6 border-t border-tertiary">
                  <h3 className="subheading-md text-error mb-2">
                    {isBasic ? 'Delete this business profile' : 'Danger Zone'}
                  </h3>
                  <p className="paragraph-sm text-tertiary mb-4">
                    {isBasic
                      ? `Removes ${workspace.name} from Mia — posts, brand kit and website notes go with it. This can't be undone.`
                      : 'Permanently delete this workspace and all its data.'}
                  </p>
                  <button
                    onClick={onOpenDeleteModal}
                    className="px-4 py-2 border border-error text-error hover:bg-error hover:text-white rounded-lg subheading-md transition-colors"
                  >
                    {isBasic ? 'Delete profile' : 'Delete Workspace'}
                  </button>
                </div>
              )}

              {/* Theme for everyone who can't reach the manager settings above. */}
              {!canManage && (
                <div className="mt-6 flex items-center justify-between gap-3 rounded-xl border border-tertiary bg-secondary px-3 py-2">
                  <div>
                    <p className="paragraph-sm text-primary">Theme</p>
                    <p className="paragraph-xs text-quaternary">Light, dark or follow your device</p>
                  </div>
                  <div className="w-[13.5rem] shrink-0">
                    <SegmentedControl options={themeOptions} value={theme} onChange={setTheme} fullWidth />
                  </div>
                </div>
              )}

              {/* Leave Workspace - Non-Owners Only (Feb 2026) */}
              {!isOwner && onLeaveWorkspace && (
                <div className="mt-8 pt-6 border-t border-tertiary">
                  <h3 className="subheading-md text-error mb-2">
                    {isBasic ? `Leave ${workspace.name}` : 'Leave Workspace'}
                  </h3>
                  <p className="paragraph-sm text-tertiary mb-4">
                    {isBasic
                      ? "You'll stop helping with their posts. The owner can invite you again."
                      : "Remove yourself from this workspace. You'll lose access to all workspace data."}
                  </p>
                  <button
                    onClick={onLeaveWorkspace}
                    className="px-4 py-2 border border-error text-error hover:bg-error hover:text-white rounded-lg subheading-md transition-colors"
                  >
                    {isBasic ? 'Leave' : 'Leave Workspace'}
                  </button>
                </div>
              )}
            </>
          </div>
        )}
      </div>

      <CreateInviteModal
        isOpen={showCreateInviteModal}
        onClose={onCloseCreateInviteModal}
        inviteRole={inviteRole}
        inviteEmail={inviteEmail}
        isLinkInvite={isLinkInvite}
        creatingInvite={creatingInvite}
        createdInviteLink={createdInviteLink}
        createdInviteEmail={createdInviteEmail}
        copySuccess={copySuccess}
        isCreateInviteDisabled={isCreateInviteDisabled}
        // Only the owner may invite admins (Josh, 19 Nov).
        canInviteAdmins={isOwner}
        isBasic={isBasic}
        onInviteTypeChange={onInviteTypeChange}
        onInviteEmailChange={onInviteEmailChange}
        onInviteRoleChange={onInviteRoleChange}
        onCreateInvite={onCreateInvite}
        onCopyInvite={onCopyInvite}
        onComplete={onCompleteInviteFlow}
        // Inviting by WhatsApp number is a Basic thing (19 Nov): agency invites by email or link.
        whatsapp={isBasic && canManage && staffOn && sessionId ? { sessionId, tenantId: workspace.tenant_id } : null}
      />

      <RenameWorkspaceModal
        isOpen={showRenameModal}
        onClose={onCloseRenameModal}
        currentName={workspace.name}
        onConfirm={onRenameWorkspace}
        renaming={renaming}
      />

      <DeleteWorkspaceModal
        isOpen={showDeleteModal}
        onClose={onCloseDeleteModal}
        workspace={workspace}
        onConfirm={onDeleteWorkspace}
        deletesAccount={isBasic && workspaceCount <= 1}
      />
    </div>
  )
}
