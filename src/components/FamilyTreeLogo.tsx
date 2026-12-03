import { publicAssetUrl } from '../lib/publicAssetUrl'

export function FamilyTreeLogo({ className = '' }: { className?: string }) {
  return <img className={`family-tree-logo ${className}`.trim()} src={publicAssetUrl('/family-tree-logo.svg')} alt="" aria-hidden="true" />
}
