export default {
  id: 'blogPost',
  name: 'Blog Post',
  displayField: 'title',
  description: 'A blog entry. Demonstrates links, arrays, validations, and locales.',
  fields: [
    { id: 'title', name: 'Title', type: 'Symbol', required: true, localized: true },
    { id: 'slug', name: 'Slug', type: 'Symbol', required: true, validations: [{ unique: true }] },
    { id: 'body', name: 'Body', type: 'RichText', required: true, localized: true },
    {
      id: 'status',
      name: 'Status',
      type: 'Symbol',
      validations: [{ in: ['draft', 'review', 'published'] }],
    },
    {
      id: 'author',
      name: 'Author',
      type: 'Link',
      linkType: 'Entry',
      validations: [{ linkContentType: ['author'] }],
    },
    {
      id: 'categories',
      name: 'Categories',
      type: 'Array',
      items: {
        type: 'Link',
        linkType: 'Entry',
        validations: [{ linkContentType: ['category'] }],
      },
      validations: [{ size: { min: 1, max: 5 } }],
    },
    { id: 'heroImage', name: 'Hero Image', type: 'Link', linkType: 'Asset' },
  ],
};
