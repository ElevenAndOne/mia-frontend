import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useSession } from '../../../contexts/session-context'
import { apiFetch } from '../../../utils/api'
import { useClipboard } from '../../../hooks/use-clipboard'
import { renameWorkspace } from '../services/workspace-service'
import {
  buildWorkspaceInviteRows,
  buildWorkspaceMemberRows,
  buildWorkspaceOverviewItems,
  buildUnifiedPersonRows,
  type WorkspaceOverviewItem,
  type WorkspacePersonRow,
} from '../utils/workspace-settings'
import { useExperience } from './use-experience'
import { useWorkspaceSettings } from './use-workspace-settings'

export const useWorkspaceSettingsPage = () => {
  const {
    activeWorkspace,
    availableWorkspaces,
    sessionId,
    user,
    refreshWorkspaces,
    deleteWorkspace,
    switchWorkspace,
  } = useSession()
  // The list of workspaces is a choice, and on Basic there is no choice to make: one
  // workspace, and the menu item they tapped already said which page they wanted. Opening
  // on the list would make them pick their only option before seeing anything.
  const { isBasic } = useExperience()
  // Agency (19 Nov 2026): Settings opens straight on the open workspace, like Basic. The
  // workspace lives in the address (?ws=<id>) so a refresh, a shared link and the breadcrumb
  // all land on it; the list of every workspace is ?view=all. Basic never sees the list.
  const [searchParams, setSearchParams] = useSearchParams()
  const wsParam = searchParams.get('ws')
  const showList = !isBasic && searchParams.get('view') === 'all'
  const selectedWorkspaceId: string | null = isBasic
    ? (activeWorkspace?.tenant_id ?? null)
    : showList
      ? null
      : (wsParam && availableWorkspaces.some((w) => w.tenant_id === wsParam) ? wsParam : null) ??
        activeWorkspace?.tenant_id ??
        null
  // Basic: a link from Mia on WhatsApp names its business (?ws=<id>&tab=brand, 17 Dec 2026). An owner of two
  // businesses lands on the one the message was about, never on whichever was open last.
  useEffect(() => {
    if (!isBasic || !wsParam || wsParam === activeWorkspace?.tenant_id) return
    if (availableWorkspaces.some((w) => w.tenant_id === wsParam))
      void switchWorkspace(wsParam, window.location.pathname + window.location.search)
  }, [isBasic, wsParam, activeWorkspace?.tenant_id, availableWorkspaces, switchWorkspace])
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [showCreateInviteModal, setShowCreateInviteModal] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [inviteRole, setInviteRole] = useState('viewer')
  const [inviteEmail, setInviteEmail] = useState('')
  // Agency opens on Email (19 Nov: Email first, then Invite link); Basic is email only.
  const [isLinkInvite, setIsLinkInvite] = useState(false)
  const [creatingInvite, setCreatingInvite] = useState(false)
  const [createdInviteLink, setCreatedInviteLink] = useState<string | null>(null)
  const [createdInviteEmail, setCreatedInviteEmail] = useState<string | null>(null)
  const { copied: copySuccess, copy } = useClipboard()

  const selectedWorkspace = useMemo(() => {
    if (!selectedWorkspaceId) return null
    return (
      availableWorkspaces.find((workspace) => workspace.tenant_id === selectedWorkspaceId) || null
    )
  }, [availableWorkspaces, selectedWorkspaceId])

  const canManage = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin'
  const isOwner = selectedWorkspace?.role === 'owner'

  const {
    members,
    invites,
    loading,
    error,
    setError,
    setMembers,
    setInvites,
    createInvite,
    revokeInvite,
    removeMember,
    updateMemberRole,
    transferOwnership,
  } = useWorkspaceSettings({
    sessionId,
    workspaceId: selectedWorkspaceId,
    canManage,
  })

  const overviewItems = useMemo<WorkspaceOverviewItem[]>(() => {
    return buildWorkspaceOverviewItems(availableWorkspaces, activeWorkspace?.tenant_id)
  }, [availableWorkspaces, activeWorkspace?.tenant_id])

  const memberRows = useMemo(() => {
    return buildWorkspaceMemberRows(members, {
      currentUserId: user?.google_user_id,
      canManage: Boolean(canManage),
      isOwner: Boolean(isOwner),
    })
  }, [members, user?.google_user_id, canManage, isOwner])

  const inviteBaseUrl = useMemo(() => `${window.location.origin}/invite/`, [])

  const pendingInvites = useMemo(() => {
    return buildWorkspaceInviteRows(invites, inviteBaseUrl)
  }, [invites, inviteBaseUrl])

  const unifiedPeople = useMemo<WorkspacePersonRow[]>(() => {
    return buildUnifiedPersonRows(memberRows, pendingInvites)
  }, [memberRows, pendingInvites])

  const handleSelectWorkspace = useCallback(
    (workspaceId: string) => {
      // A fresh workspace opens on its first tab: no leftover ?tab= from the last one.
      setSearchParams({ ws: workspaceId })
      setMembers([])
      setInvites([])
      setShowCreateInviteModal(false)
      setCreatedInviteLink(null)
      setError(null)
    },
    [setMembers, setInvites, setError, setSearchParams]
  )

  const handleBackToOverview = useCallback(() => {
    if (!isBasic) setSearchParams({ view: 'all' })
    setMembers([])
    setInvites([])
    setError(null)
  }, [setMembers, setInvites, setError, isBasic, setSearchParams])

  const handleWorkspaceCreated = useCallback(async () => {
    setShowCreateModal(false)
    await refreshWorkspaces()
  }, [refreshWorkspaces])

  const handleCreateInvite = useCallback(async () => {
    if (!selectedWorkspaceId || !sessionId) return
    try {
      setCreatingInvite(true)
      setError(null)
      const payload: { role: string; email?: string } = { role: inviteRole }
      if (!isLinkInvite && inviteEmail.trim()) {
        payload.email = inviteEmail.trim()
      }
      const invite = await createInvite(payload)
      if (!invite) return
      setCreatedInviteLink(`${window.location.origin}/invite/${invite.invite_id}`)
      setCreatedInviteEmail(invite.email_sent ? (payload.email ?? null) : null)
      setInviteEmail('')
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create invite'
      setError(message)
    } finally {
      setCreatingInvite(false)
    }
  }, [
    selectedWorkspaceId,
    sessionId,
    inviteRole,
    inviteEmail,
    isLinkInvite,
    createInvite,
    setError,
  ])

  const handleRevokeInvite = useCallback(
    async (inviteId: string) => {
      if (!selectedWorkspaceId || !sessionId) return
      try {
        await revokeInvite(inviteId)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to revoke invite'
        setError(message)
      }
    },
    [selectedWorkspaceId, sessionId, revokeInvite, setError]
  )

  const handleRemoveMember = useCallback(
    async (userId: string) => {
      if (!selectedWorkspaceId || !sessionId) return
      try {
        await removeMember(userId)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to remove member'
        setError(message)
      }
    },
    [selectedWorkspaceId, sessionId, removeMember, setError]
  )

  const handleUpdateRole = useCallback(
    async (userId: string, newRole: string) => {
      if (!selectedWorkspaceId || !sessionId) return
      try {
        await updateMemberRole(userId, newRole)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to update role'
        setError(message)
      }
    },
    [selectedWorkspaceId, sessionId, updateMemberRole, setError]
  )

  const handleTransferOwnership = useCallback(
    async (userId: string) => {
      if (!selectedWorkspaceId || !sessionId) return
      try {
        await transferOwnership(userId)
        // The caller is now an admin here, so re-read the workspace list — its `role`
        // is what hides the owner-only controls (transfer, role changes, delete).
        await refreshWorkspaces?.()
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to transfer ownership'
        setError(message)
      }
    },
    [selectedWorkspaceId, sessionId, transferOwnership, refreshWorkspaces, setError]
  )

  const handleCopyInvite = useCallback(
    (inviteLink: string) => {
      copy(inviteLink)
    },
    [copy]
  )

  const openCreateModal = useCallback(() => setShowCreateModal(true), [])
  const closeCreateModal = useCallback(() => setShowCreateModal(false), [])

  const openCreateInviteModal = useCallback(() => setShowCreateInviteModal(true), [])
  const closeCreateInviteModal = useCallback(() => {
    setShowCreateInviteModal(false)
    setInviteEmail('')
    setCreatedInviteLink(null)
  }, [])

  const completeInviteFlow = useCallback(() => {
    setCreatedInviteLink(null)
    setCreatedInviteEmail(null)
    setShowCreateInviteModal(false)
    setInviteEmail('')
    setInviteRole('viewer')
    setIsLinkInvite(false)
  }, [])

  const [showRenameModal, setShowRenameModal] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const openRenameModal = useCallback(() => setShowRenameModal(true), [])
  const closeRenameModal = useCallback(() => setShowRenameModal(false), [])

  const handleRenameWorkspace = useCallback(
    async (newName: string): Promise<boolean> => {
      if (!selectedWorkspaceId || !sessionId || !newName.trim()) return false
      try {
        setRenaming(true)
        setError(null)
        await renameWorkspace(sessionId, selectedWorkspaceId, newName.trim())
        await refreshWorkspaces()
        setShowRenameModal(false)
        return true
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to rename workspace'
        setError(message)
        return false
      } finally {
        setRenaming(false)
      }
    },
    [selectedWorkspaceId, sessionId, refreshWorkspaces, setError]
  )

  const openDeleteModal = useCallback(() => setShowDeleteModal(true), [])
  const closeDeleteModal = useCallback(() => setShowDeleteModal(false), [])

  const handleDeleteWorkspace = useCallback(async (): Promise<boolean> => {
    if (!selectedWorkspaceId) return false
    const wasActive = activeWorkspace?.tenant_id === selectedWorkspaceId
    const success = await deleteWorkspace(selectedWorkspaceId)
    if (success) {
      if (!isBasic) setSearchParams({ view: 'all' })
      const remaining = availableWorkspaces.filter((w) => w.tenant_id !== selectedWorkspaceId)
      if (remaining.length === 0) {
        setShowCreateModal(true)
      } else if (wasActive) {
        // Auto-switch to the next available workspace instead of leaving user in a broken state
        await switchWorkspace(remaining[0].tenant_id)
      }
    }
    return success
  }, [selectedWorkspaceId, activeWorkspace, deleteWorkspace, availableWorkspaces, switchWorkspace, isBasic, setSearchParams])

  const handleLeaveWorkspace = useCallback(async (): Promise<boolean> => {
    if (!selectedWorkspaceId || !sessionId) return false

    try {
      const response = await apiFetch(`/api/tenants/${selectedWorkspaceId}/leave`, {
        method: 'POST',
        headers: {
          'X-Session-ID': sessionId,
          'Content-Type': 'application/json',
        },
      })

      if (response.ok) {
        // Refresh workspaces to remove the one we left
        await refreshWorkspaces()
        if (!isBasic) setSearchParams({ view: 'all' })
        return true
      }

      const data = await response.json()
      setError(data.detail || 'Failed to leave workspace')
      return false
    } catch {
      setError('Network error while leaving workspace')
      return false
    }
  }, [selectedWorkspaceId, sessionId, refreshWorkspaces, setError, isBasic, setSearchParams])

  const isCreateInviteDisabled = creatingInvite || (!isLinkInvite && !inviteEmail.trim())

  return {
    activeWorkspaceId: activeWorkspace?.tenant_id ?? null,
    selectedWorkspaceId,
    selectedWorkspace,
    overviewItems,
    showCreateModal,
    openCreateModal,
    closeCreateModal,
    handleWorkspaceCreated,
    canManage: Boolean(canManage),
    isOwner: Boolean(isOwner),
    loading,
    error,
    unifiedPeople,
    showCreateInviteModal,
    inviteRole,
    inviteEmail,
    isLinkInvite,
    creatingInvite,
    createdInviteLink,
    createdInviteEmail,
    copySuccess,
    isCreateInviteDisabled,
    handleSelectWorkspace,
    handleBackToOverview,
    handleCreateInvite,
    handleRevokeInvite,
    handleRemoveMember,
    handleUpdateRole,
    handleTransferOwnership,
    handleCopyInvite,
    openCreateInviteModal,
    closeCreateInviteModal,
    completeInviteFlow,
    setInviteRole,
    setInviteEmail,
    setIsLinkInvite,
    showRenameModal,
    openRenameModal,
    closeRenameModal,
    handleRenameWorkspace,
    renaming,
    showDeleteModal,
    openDeleteModal,
    closeDeleteModal,
    handleDeleteWorkspace,
    handleLeaveWorkspace,
  }
}
