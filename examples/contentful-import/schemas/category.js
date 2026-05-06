export default {
  id: 'category',
  name: 'Category',
  displayField: 'name',
  fields: [
    { id: 'name', name: 'Name', type: 'Symbol', required: true, localized: true },
    { id: 'slug', name: 'Slug', type: 'Symbol', required: true, validations: [{ unique: true }] },
  ],
};
