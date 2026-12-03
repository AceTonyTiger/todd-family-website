type Props = { image: string; alt: string; caption: string; className?: string }
export function Polaroid({ image, alt, caption, className = '' }: Props) {
  return <figure className={`polaroid ${className}`}><img src={image} alt={alt} /><figcaption>{caption}</figcaption></figure>
}
