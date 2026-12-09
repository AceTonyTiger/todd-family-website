import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { storyBlocks } from './FamilyStories'

describe('family story text formatting', () => {
  it('renders paragraphs, headings, bold and italic with text-only React nodes', () => {
    render(<>{storyBlocks('## A heading\n\nA **bold** and *italic* paragraph.\n\n<script>not markup</script>')}</>)
    expect(screen.getByRole('heading', { name: 'A heading', level: 2 })).toBeInTheDocument()
    expect(screen.getByText('bold').tagName).toBe('STRONG')
    expect(screen.getByText('italic').tagName).toBe('EM')
    expect(screen.getByText('<script>not markup</script>')).toBeInTheDocument()
    expect(document.querySelector('script')).toBeNull()
  })
})
