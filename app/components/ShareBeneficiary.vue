<script setup lang="ts">
/**
 * Bénéficiaire d'un partage (nom, adresse, type d'accès et droit), titulaire d'un accès à une boîte partagée,
 * échéance d'un service Gandi (date, renouvellement automatique), personne ayant un compte Sage (groupes Entra, écart)
 * titulaire d'un rôle Entra (type de compte, origine, groupe, écart) ou compte d'un groupe AD à privilèges.
 */
const props = defineProps<{ data: Record<string, string> }>()

const domain = computed(() => !!props.data.domain)
/** Jours restants avant l'échéance du domaine (négatif : échu). */
const daysLeft = computed(() => props.data.domainExpiresAt ? Math.floor((new Date(props.data.domainExpiresAt).getTime() - Date.now()) / 86_400_000) : null)
const parsed = computed(() => {
  if (props.data.adGroup) {
    return { name: props.data.principalName ?? props.data.adAccount ?? '—', email: props.data.adAccount ?? null }
  }
  if (props.data.roleName) {
    return { name: props.data.principalName ?? '—', email: props.data.principalUpn ?? props.data.principalOrigin ?? null }
  }
  if (props.data.sageDossier) {
    return { name: props.data.personName ?? props.data.adAccount ?? '—', email: props.data.personUpn ?? props.data.adAccount ?? null }
  }
  if (domain.value) {
    return { name: props.data.domainExpiresAt ? `Échéance le ${formatDate(props.data.domainExpiresAt)}` : 'Échéance inconnue', email: daysLeft.value === null ? null : daysLeft.value < 0 ? 'Échu' : `Dans ${daysLeft.value} jour(s)` }
  }
  if (props.data.trustee) {
    return props.data.trusteeName ? { name: props.data.trusteeName, email: props.data.trustee } : { name: props.data.trustee, email: null }
  }
  const value = props.data.beneficiary ?? '—'
  const match = value.match(/^(.*?)\s*<([^>]+)>$/)
  return match ? { name: match[1]!, email: match[2]! } : { name: value, email: null }
})
const anonymous = computed(() => props.data.access?.includes('Tout le monde'))
</script>

<template>
  <div class="flex items-start gap-3">
    <UAvatar
      :icon="domain ? 'i-lucide-calendar-clock' : anonymous ? 'i-lucide-globe' : 'i-lucide-user-round'"
      size="md"
      :class="anonymous ? 'bg-error/10 text-error' : 'bg-elevated text-muted'"
    />
    <div class="min-w-0">
      <p class="font-medium break-words">{{ parsed.name }}</p>
      <p v-if="parsed.email" class="text-xs text-muted break-all">{{ parsed.email }}</p>
      <div class="mt-1.5 flex flex-wrap gap-1">
        <UBadge
          v-if="data.access"
          :icon="anonymous ? 'i-lucide-link' : 'i-lucide-user-check'"
          :color="anonymous ? 'error' : 'neutral'"
          variant="soft"
          size="sm"
          :label="data.access"
        />
        <UBadge v-if="data.role" icon="i-lucide-key-round" color="neutral" variant="soft" size="sm" :label="data.role" />
        <UBadge v-if="data.autorenew" icon="i-lucide-refresh-cw" :color="data.autorenew === 'Activé' ? 'success' : 'warning'" variant="soft" size="sm" :label="`Renouvellement auto ${data.autorenew.toLowerCase()}`" />
        <UBadge v-if="daysLeft !== null && daysLeft < 60" icon="i-lucide-alarm-clock" color="error" variant="soft" size="sm" label="Échéance proche" />
        <UBadge v-if="data.right" icon="i-lucide-key-round" :color="data.rightKey === 'full' ? 'warning' : 'neutral'" variant="soft" size="sm" :label="data.right" />
        <UBadge v-if="data.principalKind" :icon="data.partnerName ? 'i-lucide-handshake' : data.principalKind === 'Application' ? 'i-lucide-app-window' : 'i-lucide-user'" color="neutral" variant="soft" size="sm" :label="data.principalKind" />
        <UBadge v-if="data.principalUpn && data.principalOrigin" icon="i-lucide-server" color="neutral" variant="soft" size="sm" :label="data.principalOrigin" />
        <UBadge v-if="data.adStatus === 'Désactivé' && !data.anomaly" icon="i-lucide-user-x" color="warning" variant="soft" size="sm" label="Compte désactivé" />
        <UBadge v-if="data.adViaGroup" icon="i-lucide-users" color="neutral" variant="soft" size="sm" :label="`Via le groupe ${data.adViaGroup}`" />
        <UBadge v-if="data.viaGroup" icon="i-lucide-users" color="neutral" variant="soft" size="sm" :label="`Via le groupe ${data.viaGroup}`" />
        <UBadge v-if="data.anomaly" icon="i-lucide-triangle-alert" color="error" variant="soft" size="sm" :label="data.anomaly" />
        <UBadge v-else-if="data.entraGroups" icon="i-lucide-users" color="neutral" variant="soft" size="sm" :label="data.entraGroups" />
      </div>
    </div>
  </div>
</template>
