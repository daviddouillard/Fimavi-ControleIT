/** Réponses du valideur, avec un vocabulaire propre à chaque modèle de contrôle. */
export type Decision = 'keep' | 'remove' | 'reassign'

export interface DecisionWording {
  /** Bouton du choix (ex. « Valider le partage »). */
  action: string
  /** État de la ligne une fois la réponse donnée (ex. « Partage validé »). */
  state: string
  description: string
  placeholder: string
}

const SHAREPOINT: Record<'keep' | 'remove', DecisionWording> = {
  keep: { action: 'Valider le partage', state: 'Partage validé', description: 'Le partage est légitime et doit être conservé.', placeholder: 'Pourquoi ce partage est-il nécessaire ?' },
  remove: { action: 'Arrêter le partage', state: 'Partage à arrêter', description: 'L\'IT retirera cet accès.', placeholder: 'Pourquoi ce partage doit-il être arrêté ?' }
}

const WORDINGS: Record<string, Record<'keep' | 'remove', DecisionWording>> = {
  'sharepoint-external': SHAREPOINT,
  'exchange-shared-mailboxes': {
    keep: { action: 'Conserver l\'accès', state: 'Accès conservé', description: 'Cette personne a toujours besoin de cet accès.', placeholder: 'Pourquoi cet accès est-il nécessaire ?' },
    remove: { action: 'Retirer l\'accès', state: 'Accès à retirer', description: 'L\'IT retirera cet accès.', placeholder: 'Pourquoi cet accès doit-il être retiré ?' }
  },
  'gandi-domains': {
    keep: { action: 'Renouveler', state: 'À renouveler', description: 'Le service sert toujours : il doit être renouvelé.', placeholder: 'À quoi sert ce domaine, certificat ou hébergement ?' },
    remove: { action: 'Ne plus renouveler', state: 'À ne plus renouveler', description: 'L\'IT désactivera le renouvellement : le service expirera à son échéance.', placeholder: 'Pourquoi n\'est-il plus utile ?' }
  },
  'sage-access': {
    keep: { action: 'Valider l\'accès', state: 'Accès validé', description: 'Cette personne a toujours besoin de ce dossier Sage.', placeholder: 'Pourquoi cet accès est-il nécessaire ?' },
    remove: { action: 'Retirer l\'accès', state: 'Accès à retirer', description: 'L\'IT retirera l\'accès à ce dossier dans Sage.', placeholder: 'Pourquoi cet accès doit-il être retiré ?' }
  },
  'entra-roles': {
    keep: { action: 'Valider le rôle', state: 'Rôle validé', description: 'Ce compte a toujours besoin de ce rôle.', placeholder: 'Pourquoi ce rôle est-il nécessaire ?' },
    remove: { action: 'Retirer le rôle', state: 'Rôle à retirer', description: 'L\'IT retirera ce rôle dans Entra.', placeholder: 'Pourquoi ce rôle doit-il être retiré ?' }
  },
  'ad-privileged': {
    keep: { action: 'Valider l\'appartenance', state: 'Appartenance validée', description: 'Ce compte a toujours besoin des droits de ce groupe.', placeholder: 'Pourquoi ce compte a-t-il besoin de ces droits ?' },
    remove: { action: 'Retirer du groupe', state: 'À retirer du groupe', description: 'L\'IT retirera ce compte du groupe dans l\'AD.', placeholder: 'Pourquoi ce compte doit-il être retiré ?' }
  }
}

const REASSIGN: DecisionWording = {
  action: 'Mauvaise attribution',
  state: 'Mauvaise attribution',
  description: 'Cette ligne ne me concerne pas : elle repart à l\'IT.',
  placeholder: 'Qui devrait répondre à ma place ?'
}

export function decisionWording(decision: Decision, template?: string | null): DecisionWording {
  if (decision === 'reassign') return REASSIGN
  return (WORDINGS[template ?? ''] ?? SHAREPOINT)[decision]
}
