export default {
  id: 'author',
  name: 'Author',
  displayField: 'name',
  fields: [
    { id: 'name', name: 'Name', type: 'Symbol', required: true },
    { id: 'bio', name: 'Bio', type: 'Text', localized: true },
    { id: 'avatar', name: 'Avatar', type: 'Link', linkType: 'Asset' },
    {
      id: 'email',
      name: 'Email',
      type: 'Symbol',
      validations: [{ regexp: { pattern: '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$' } }],
    },
  ],
};
