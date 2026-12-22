import defaultMdxComponents from 'fumadocs-ui/mdx'

type MdxComponents = Record<string, React.ComponentType<unknown> | undefined>

export function getMDXComponents(components?: MdxComponents): MdxComponents {
  return {
    ...(defaultMdxComponents as MdxComponents),
    ...components,
  }
}

export function useMDXComponents(components: MdxComponents): MdxComponents {
  return getMDXComponents(components)
}
