/** The build puts the text of a Containerfile into the server. */
declare module '*.Containerfile' {
  const text: string;
  export default text;
}
