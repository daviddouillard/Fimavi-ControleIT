import type { CollectionContext, ControlModule } from '../types'
import { adLine, adPrivilegedConfigSchema, byExposure } from './rows'

export { AdImportError, parseAdCsv } from './rows'

/**
 * Comptes à privilèges AD : les lignes viennent du fichier CSV déposé à la création de la session (contrôlé à l'import
 * et rangé dans la configuration). Aucun accès à l'AD ; le retrait d'un compte d'un groupe se fait à la main par l'IT.
 */
export function adPrivilegedModule(): ControlModule {
  return {
    async collect(ctx: CollectionContext) {
      const config = adPrivilegedConfigSchema.parse(ctx.config)
      await ctx.progress({ site: config.domain, sitesDone: 0, sitesTotal: 1 })
      // Comptes désactivés : non remontés (le script les écarte déjà ; un ancien fichier peut encore en contenir).
      await ctx.addLines(config.rows.filter(row => row.enabled === 'Oui').map(adLine).sort(byExposure))
      await ctx.progress({ sitesDone: 1, sitesTotal: 1 })
    }
  }
}
