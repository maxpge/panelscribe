/* eslint-disable */
// @ts-nocheck
// The script scripts/generate-validators.ts makes this file. Do not edit it.
// Run "npm run generate -w packages/core" after a change to a file in schemas/.
'use strict';
export const project = validate20;
const schema31 = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:panelscribe:schema:project',
  title: 'Panelscribe project file',
  description: 'The file panelscribe.yaml in the root of a project folder. See docs/FORMAT.md.',
  type: 'object',
  required: ['format_version', 'project_id', 'title', 'authors', 'profile', 'sections', 'story'],
  properties: {
    format_version: {
      description: 'The version of the project format. Panelscribe uses this value for migrations.',
      type: 'integer',
      const: 1,
    },
    project_id: {
      description:
        'A random UUID in lowercase. It identifies the project for the recovery log and the history store.',
      type: 'string',
      pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
    },
    title: { description: 'The title of the manuscript.', type: 'string', minLength: 1 },
    authors: {
      description: 'The authors, in order.',
      type: 'array',
      items: { $ref: '#/$defs/author' },
    },
    profile: { description: 'The ID of the journal profile.', $ref: '#/$defs/id' },
    sections: {
      description:
        'The section order. Each entry is a section ID. The entry "results" is the place of the Results.',
      type: 'array',
      items: { $ref: '#/$defs/id' },
    },
    story: {
      description:
        'The order of the Results cards. Each entry is a result ID. Only this file stores the order.',
      type: 'array',
      items: { $ref: '#/$defs/id' },
    },
  },
  additionalProperties: false,
  $defs: {
    id: {
      description:
        'An ID: lowercase letters a to z, digits and single hyphens. It starts with a letter. Maximum 64 characters. Not a Windows reserved name.',
      type: 'string',
      maxLength: 64,
      pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
      not: {
        enum: [
          'con',
          'prn',
          'aux',
          'nul',
          'com1',
          'com2',
          'com3',
          'com4',
          'com5',
          'com6',
          'com7',
          'com8',
          'com9',
          'lpt1',
          'lpt2',
          'lpt3',
          'lpt4',
          'lpt5',
          'lpt6',
          'lpt7',
          'lpt8',
          'lpt9',
        ],
      },
    },
    author: {
      description: 'One author.',
      type: 'object',
      required: ['name'],
      properties: {
        name: { description: 'The full name of the author.', type: 'string', minLength: 1 },
        affiliations: {
          description: 'The affiliations of the author.',
          type: 'array',
          items: { type: 'string', minLength: 1 },
        },
        orcid: {
          description: 'The ORCID iD, for example 0000-0002-1825-0097.',
          type: 'string',
          pattern: '^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$',
        },
        email: { description: 'The e-mail address.', type: 'string', format: 'email' },
        corresponding: { description: 'True for a corresponding author.', type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
};
const schema32 = {
  description: 'One author.',
  type: 'object',
  required: ['name'],
  properties: {
    name: { description: 'The full name of the author.', type: 'string', minLength: 1 },
    affiliations: {
      description: 'The affiliations of the author.',
      type: 'array',
      items: { type: 'string', minLength: 1 },
    },
    orcid: {
      description: 'The ORCID iD, for example 0000-0002-1825-0097.',
      type: 'string',
      pattern: '^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$',
    },
    email: { description: 'The e-mail address.', type: 'string', format: 'email' },
    corresponding: { description: 'True for a corresponding author.', type: 'boolean' },
  },
  additionalProperties: false,
};
const schema33 = {
  description:
    'An ID: lowercase letters a to z, digits and single hyphens. It starts with a letter. Maximum 64 characters. Not a Windows reserved name.',
  type: 'string',
  maxLength: 64,
  pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
  not: {
    enum: [
      'con',
      'prn',
      'aux',
      'nul',
      'com1',
      'com2',
      'com3',
      'com4',
      'com5',
      'com6',
      'com7',
      'com8',
      'com9',
      'lpt1',
      'lpt2',
      'lpt3',
      'lpt4',
      'lpt5',
      'lpt6',
      'lpt7',
      'lpt8',
      'lpt9',
    ],
  },
};
const pattern4 = new RegExp('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', 'u');
const pattern5 = new RegExp('^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$', 'u');
const pattern6 = new RegExp('^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$', 'u');
const formats0 =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

function validate20(
  data,
  { instancePath = '', parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
  /*# sourceURL="urn:panelscribe:schema:project" */ let vErrors = null;
  let errors = 0;
  const evaluated0 = validate20.evaluated;
  if (evaluated0.dynamicProps) {
    evaluated0.props = undefined;
  }
  if (evaluated0.dynamicItems) {
    evaluated0.items = undefined;
  }
  if (data && typeof data == 'object' && !Array.isArray(data)) {
    if (data.format_version === undefined) {
      const err0 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'format_version' },
      };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.project_id === undefined) {
      const err1 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'project_id' },
      };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    if (data.title === undefined) {
      const err2 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'title' },
      };
      if (vErrors === null) {
        vErrors = [err2];
      } else {
        vErrors.push(err2);
      }
      errors++;
    }
    if (data.authors === undefined) {
      const err3 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'authors' },
      };
      if (vErrors === null) {
        vErrors = [err3];
      } else {
        vErrors.push(err3);
      }
      errors++;
    }
    if (data.profile === undefined) {
      const err4 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'profile' },
      };
      if (vErrors === null) {
        vErrors = [err4];
      } else {
        vErrors.push(err4);
      }
      errors++;
    }
    if (data.sections === undefined) {
      const err5 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'sections' },
      };
      if (vErrors === null) {
        vErrors = [err5];
      } else {
        vErrors.push(err5);
      }
      errors++;
    }
    if (data.story === undefined) {
      const err6 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'story' },
      };
      if (vErrors === null) {
        vErrors = [err6];
      } else {
        vErrors.push(err6);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(
        key0 === 'format_version' ||
        key0 === 'project_id' ||
        key0 === 'title' ||
        key0 === 'authors' ||
        key0 === 'profile' ||
        key0 === 'sections' ||
        key0 === 'story'
      )) {
        const err7 = {
          instancePath,
          schemaPath: '#/additionalProperties',
          keyword: 'additionalProperties',
          params: { additionalProperty: key0 },
        };
        if (vErrors === null) {
          vErrors = [err7];
        } else {
          vErrors.push(err7);
        }
        errors++;
      }
    }
    if (data.format_version !== undefined) {
      let data0 = data.format_version;
      if (!(typeof data0 == 'number' && !(data0 % 1) && !isNaN(data0) && isFinite(data0))) {
        const err8 = {
          instancePath: instancePath + '/format_version',
          schemaPath: '#/properties/format_version/type',
          keyword: 'type',
          params: { type: 'integer' },
        };
        if (vErrors === null) {
          vErrors = [err8];
        } else {
          vErrors.push(err8);
        }
        errors++;
      }
      if (1 !== data0) {
        const err9 = {
          instancePath: instancePath + '/format_version',
          schemaPath: '#/properties/format_version/const',
          keyword: 'const',
          params: { allowedValue: 1 },
        };
        if (vErrors === null) {
          vErrors = [err9];
        } else {
          vErrors.push(err9);
        }
        errors++;
      }
    }
    if (data.project_id !== undefined) {
      let data1 = data.project_id;
      if (typeof data1 === 'string') {
        if (!pattern4.test(data1)) {
          const err10 = {
            instancePath: instancePath + '/project_id',
            schemaPath: '#/properties/project_id/pattern',
            keyword: 'pattern',
            params: { pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' },
          };
          if (vErrors === null) {
            vErrors = [err10];
          } else {
            vErrors.push(err10);
          }
          errors++;
        }
      } else {
        const err11 = {
          instancePath: instancePath + '/project_id',
          schemaPath: '#/properties/project_id/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err11];
        } else {
          vErrors.push(err11);
        }
        errors++;
      }
    }
    if (data.title !== undefined) {
      let data2 = data.title;
      if (typeof data2 === 'string') {
        if (data2.length < 1) {
          const err12 = {
            instancePath: instancePath + '/title',
            schemaPath: '#/properties/title/minLength',
            keyword: 'minLength',
            params: { limit: 1 },
          };
          if (vErrors === null) {
            vErrors = [err12];
          } else {
            vErrors.push(err12);
          }
          errors++;
        }
      } else {
        const err13 = {
          instancePath: instancePath + '/title',
          schemaPath: '#/properties/title/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err13];
        } else {
          vErrors.push(err13);
        }
        errors++;
      }
    }
    if (data.authors !== undefined) {
      let data3 = data.authors;
      if (Array.isArray(data3)) {
        const len0 = data3.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data4 = data3[i0];
          if (data4 && typeof data4 == 'object' && !Array.isArray(data4)) {
            if (data4.name === undefined) {
              const err14 = {
                instancePath: instancePath + '/authors/' + i0,
                schemaPath: '#/$defs/author/required',
                keyword: 'required',
                params: { missingProperty: 'name' },
              };
              if (vErrors === null) {
                vErrors = [err14];
              } else {
                vErrors.push(err14);
              }
              errors++;
            }
            for (const key1 in data4) {
              if (!(
                key1 === 'name' ||
                key1 === 'affiliations' ||
                key1 === 'orcid' ||
                key1 === 'email' ||
                key1 === 'corresponding'
              )) {
                const err15 = {
                  instancePath: instancePath + '/authors/' + i0,
                  schemaPath: '#/$defs/author/additionalProperties',
                  keyword: 'additionalProperties',
                  params: { additionalProperty: key1 },
                };
                if (vErrors === null) {
                  vErrors = [err15];
                } else {
                  vErrors.push(err15);
                }
                errors++;
              }
            }
            if (data4.name !== undefined) {
              let data5 = data4.name;
              if (typeof data5 === 'string') {
                if (data5.length < 1) {
                  const err16 = {
                    instancePath: instancePath + '/authors/' + i0 + '/name',
                    schemaPath: '#/$defs/author/properties/name/minLength',
                    keyword: 'minLength',
                    params: { limit: 1 },
                  };
                  if (vErrors === null) {
                    vErrors = [err16];
                  } else {
                    vErrors.push(err16);
                  }
                  errors++;
                }
              } else {
                const err17 = {
                  instancePath: instancePath + '/authors/' + i0 + '/name',
                  schemaPath: '#/$defs/author/properties/name/type',
                  keyword: 'type',
                  params: { type: 'string' },
                };
                if (vErrors === null) {
                  vErrors = [err17];
                } else {
                  vErrors.push(err17);
                }
                errors++;
              }
            }
            if (data4.affiliations !== undefined) {
              let data6 = data4.affiliations;
              if (Array.isArray(data6)) {
                const len1 = data6.length;
                for (let i1 = 0; i1 < len1; i1++) {
                  let data7 = data6[i1];
                  if (typeof data7 === 'string') {
                    if (data7.length < 1) {
                      const err18 = {
                        instancePath: instancePath + '/authors/' + i0 + '/affiliations/' + i1,
                        schemaPath: '#/$defs/author/properties/affiliations/items/minLength',
                        keyword: 'minLength',
                        params: { limit: 1 },
                      };
                      if (vErrors === null) {
                        vErrors = [err18];
                      } else {
                        vErrors.push(err18);
                      }
                      errors++;
                    }
                  } else {
                    const err19 = {
                      instancePath: instancePath + '/authors/' + i0 + '/affiliations/' + i1,
                      schemaPath: '#/$defs/author/properties/affiliations/items/type',
                      keyword: 'type',
                      params: { type: 'string' },
                    };
                    if (vErrors === null) {
                      vErrors = [err19];
                    } else {
                      vErrors.push(err19);
                    }
                    errors++;
                  }
                }
              } else {
                const err20 = {
                  instancePath: instancePath + '/authors/' + i0 + '/affiliations',
                  schemaPath: '#/$defs/author/properties/affiliations/type',
                  keyword: 'type',
                  params: { type: 'array' },
                };
                if (vErrors === null) {
                  vErrors = [err20];
                } else {
                  vErrors.push(err20);
                }
                errors++;
              }
            }
            if (data4.orcid !== undefined) {
              let data8 = data4.orcid;
              if (typeof data8 === 'string') {
                if (!pattern5.test(data8)) {
                  const err21 = {
                    instancePath: instancePath + '/authors/' + i0 + '/orcid',
                    schemaPath: '#/$defs/author/properties/orcid/pattern',
                    keyword: 'pattern',
                    params: { pattern: '^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$' },
                  };
                  if (vErrors === null) {
                    vErrors = [err21];
                  } else {
                    vErrors.push(err21);
                  }
                  errors++;
                }
              } else {
                const err22 = {
                  instancePath: instancePath + '/authors/' + i0 + '/orcid',
                  schemaPath: '#/$defs/author/properties/orcid/type',
                  keyword: 'type',
                  params: { type: 'string' },
                };
                if (vErrors === null) {
                  vErrors = [err22];
                } else {
                  vErrors.push(err22);
                }
                errors++;
              }
            }
            if (data4.email !== undefined) {
              let data9 = data4.email;
              if (typeof data9 === 'string') {
                if (!formats0.test(data9)) {
                  const err23 = {
                    instancePath: instancePath + '/authors/' + i0 + '/email',
                    schemaPath: '#/$defs/author/properties/email/format',
                    keyword: 'format',
                    params: { format: 'email' },
                  };
                  if (vErrors === null) {
                    vErrors = [err23];
                  } else {
                    vErrors.push(err23);
                  }
                  errors++;
                }
              } else {
                const err24 = {
                  instancePath: instancePath + '/authors/' + i0 + '/email',
                  schemaPath: '#/$defs/author/properties/email/type',
                  keyword: 'type',
                  params: { type: 'string' },
                };
                if (vErrors === null) {
                  vErrors = [err24];
                } else {
                  vErrors.push(err24);
                }
                errors++;
              }
            }
            if (data4.corresponding !== undefined) {
              if (typeof data4.corresponding !== 'boolean') {
                const err25 = {
                  instancePath: instancePath + '/authors/' + i0 + '/corresponding',
                  schemaPath: '#/$defs/author/properties/corresponding/type',
                  keyword: 'type',
                  params: { type: 'boolean' },
                };
                if (vErrors === null) {
                  vErrors = [err25];
                } else {
                  vErrors.push(err25);
                }
                errors++;
              }
            }
          } else {
            const err26 = {
              instancePath: instancePath + '/authors/' + i0,
              schemaPath: '#/$defs/author/type',
              keyword: 'type',
              params: { type: 'object' },
            };
            if (vErrors === null) {
              vErrors = [err26];
            } else {
              vErrors.push(err26);
            }
            errors++;
          }
        }
      } else {
        const err27 = {
          instancePath: instancePath + '/authors',
          schemaPath: '#/properties/authors/type',
          keyword: 'type',
          params: { type: 'array' },
        };
        if (vErrors === null) {
          vErrors = [err27];
        } else {
          vErrors.push(err27);
        }
        errors++;
      }
    }
    if (data.profile !== undefined) {
      let data11 = data.profile;
      const _errs29 = errors;
      const _errs30 = errors;
      if (!(
        data11 === 'con' ||
        data11 === 'prn' ||
        data11 === 'aux' ||
        data11 === 'nul' ||
        data11 === 'com1' ||
        data11 === 'com2' ||
        data11 === 'com3' ||
        data11 === 'com4' ||
        data11 === 'com5' ||
        data11 === 'com6' ||
        data11 === 'com7' ||
        data11 === 'com8' ||
        data11 === 'com9' ||
        data11 === 'lpt1' ||
        data11 === 'lpt2' ||
        data11 === 'lpt3' ||
        data11 === 'lpt4' ||
        data11 === 'lpt5' ||
        data11 === 'lpt6' ||
        data11 === 'lpt7' ||
        data11 === 'lpt8' ||
        data11 === 'lpt9'
      )) {
        const err28 = {};
        if (vErrors === null) {
          vErrors = [err28];
        } else {
          vErrors.push(err28);
        }
        errors++;
      }
      var valid8 = _errs30 === errors;
      if (valid8) {
        const err29 = {
          instancePath: instancePath + '/profile',
          schemaPath: '#/$defs/id/not',
          keyword: 'not',
          params: {},
        };
        if (vErrors === null) {
          vErrors = [err29];
        } else {
          vErrors.push(err29);
        }
        errors++;
      } else {
        errors = _errs29;
        if (vErrors !== null) {
          if (_errs29) {
            vErrors.length = _errs29;
          } else {
            vErrors = null;
          }
        }
      }
      if (typeof data11 === 'string') {
        if (data11.length > 64) {
          const err30 = {
            instancePath: instancePath + '/profile',
            schemaPath: '#/$defs/id/maxLength',
            keyword: 'maxLength',
            params: { limit: 64 },
          };
          if (vErrors === null) {
            vErrors = [err30];
          } else {
            vErrors.push(err30);
          }
          errors++;
        }
        if (!pattern6.test(data11)) {
          const err31 = {
            instancePath: instancePath + '/profile',
            schemaPath: '#/$defs/id/pattern',
            keyword: 'pattern',
            params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
          };
          if (vErrors === null) {
            vErrors = [err31];
          } else {
            vErrors.push(err31);
          }
          errors++;
        }
      } else {
        const err32 = {
          instancePath: instancePath + '/profile',
          schemaPath: '#/$defs/id/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err32];
        } else {
          vErrors.push(err32);
        }
        errors++;
      }
    }
    if (data.sections !== undefined) {
      let data12 = data.sections;
      if (Array.isArray(data12)) {
        const len2 = data12.length;
        for (let i2 = 0; i2 < len2; i2++) {
          let data13 = data12[i2];
          const _errs36 = errors;
          const _errs37 = errors;
          if (!(
            data13 === 'con' ||
            data13 === 'prn' ||
            data13 === 'aux' ||
            data13 === 'nul' ||
            data13 === 'com1' ||
            data13 === 'com2' ||
            data13 === 'com3' ||
            data13 === 'com4' ||
            data13 === 'com5' ||
            data13 === 'com6' ||
            data13 === 'com7' ||
            data13 === 'com8' ||
            data13 === 'com9' ||
            data13 === 'lpt1' ||
            data13 === 'lpt2' ||
            data13 === 'lpt3' ||
            data13 === 'lpt4' ||
            data13 === 'lpt5' ||
            data13 === 'lpt6' ||
            data13 === 'lpt7' ||
            data13 === 'lpt8' ||
            data13 === 'lpt9'
          )) {
            const err33 = {};
            if (vErrors === null) {
              vErrors = [err33];
            } else {
              vErrors.push(err33);
            }
            errors++;
          }
          var valid12 = _errs37 === errors;
          if (valid12) {
            const err34 = {
              instancePath: instancePath + '/sections/' + i2,
              schemaPath: '#/$defs/id/not',
              keyword: 'not',
              params: {},
            };
            if (vErrors === null) {
              vErrors = [err34];
            } else {
              vErrors.push(err34);
            }
            errors++;
          } else {
            errors = _errs36;
            if (vErrors !== null) {
              if (_errs36) {
                vErrors.length = _errs36;
              } else {
                vErrors = null;
              }
            }
          }
          if (typeof data13 === 'string') {
            if (data13.length > 64) {
              const err35 = {
                instancePath: instancePath + '/sections/' + i2,
                schemaPath: '#/$defs/id/maxLength',
                keyword: 'maxLength',
                params: { limit: 64 },
              };
              if (vErrors === null) {
                vErrors = [err35];
              } else {
                vErrors.push(err35);
              }
              errors++;
            }
            if (!pattern6.test(data13)) {
              const err36 = {
                instancePath: instancePath + '/sections/' + i2,
                schemaPath: '#/$defs/id/pattern',
                keyword: 'pattern',
                params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
              };
              if (vErrors === null) {
                vErrors = [err36];
              } else {
                vErrors.push(err36);
              }
              errors++;
            }
          } else {
            const err37 = {
              instancePath: instancePath + '/sections/' + i2,
              schemaPath: '#/$defs/id/type',
              keyword: 'type',
              params: { type: 'string' },
            };
            if (vErrors === null) {
              vErrors = [err37];
            } else {
              vErrors.push(err37);
            }
            errors++;
          }
        }
      } else {
        const err38 = {
          instancePath: instancePath + '/sections',
          schemaPath: '#/properties/sections/type',
          keyword: 'type',
          params: { type: 'array' },
        };
        if (vErrors === null) {
          vErrors = [err38];
        } else {
          vErrors.push(err38);
        }
        errors++;
      }
    }
    if (data.story !== undefined) {
      let data14 = data.story;
      if (Array.isArray(data14)) {
        const len3 = data14.length;
        for (let i3 = 0; i3 < len3; i3++) {
          let data15 = data14[i3];
          const _errs43 = errors;
          const _errs44 = errors;
          if (!(
            data15 === 'con' ||
            data15 === 'prn' ||
            data15 === 'aux' ||
            data15 === 'nul' ||
            data15 === 'com1' ||
            data15 === 'com2' ||
            data15 === 'com3' ||
            data15 === 'com4' ||
            data15 === 'com5' ||
            data15 === 'com6' ||
            data15 === 'com7' ||
            data15 === 'com8' ||
            data15 === 'com9' ||
            data15 === 'lpt1' ||
            data15 === 'lpt2' ||
            data15 === 'lpt3' ||
            data15 === 'lpt4' ||
            data15 === 'lpt5' ||
            data15 === 'lpt6' ||
            data15 === 'lpt7' ||
            data15 === 'lpt8' ||
            data15 === 'lpt9'
          )) {
            const err39 = {};
            if (vErrors === null) {
              vErrors = [err39];
            } else {
              vErrors.push(err39);
            }
            errors++;
          }
          var valid16 = _errs44 === errors;
          if (valid16) {
            const err40 = {
              instancePath: instancePath + '/story/' + i3,
              schemaPath: '#/$defs/id/not',
              keyword: 'not',
              params: {},
            };
            if (vErrors === null) {
              vErrors = [err40];
            } else {
              vErrors.push(err40);
            }
            errors++;
          } else {
            errors = _errs43;
            if (vErrors !== null) {
              if (_errs43) {
                vErrors.length = _errs43;
              } else {
                vErrors = null;
              }
            }
          }
          if (typeof data15 === 'string') {
            if (data15.length > 64) {
              const err41 = {
                instancePath: instancePath + '/story/' + i3,
                schemaPath: '#/$defs/id/maxLength',
                keyword: 'maxLength',
                params: { limit: 64 },
              };
              if (vErrors === null) {
                vErrors = [err41];
              } else {
                vErrors.push(err41);
              }
              errors++;
            }
            if (!pattern6.test(data15)) {
              const err42 = {
                instancePath: instancePath + '/story/' + i3,
                schemaPath: '#/$defs/id/pattern',
                keyword: 'pattern',
                params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
              };
              if (vErrors === null) {
                vErrors = [err42];
              } else {
                vErrors.push(err42);
              }
              errors++;
            }
          } else {
            const err43 = {
              instancePath: instancePath + '/story/' + i3,
              schemaPath: '#/$defs/id/type',
              keyword: 'type',
              params: { type: 'string' },
            };
            if (vErrors === null) {
              vErrors = [err43];
            } else {
              vErrors.push(err43);
            }
            errors++;
          }
        }
      } else {
        const err44 = {
          instancePath: instancePath + '/story',
          schemaPath: '#/properties/story/type',
          keyword: 'type',
          params: { type: 'array' },
        };
        if (vErrors === null) {
          vErrors = [err44];
        } else {
          vErrors.push(err44);
        }
        errors++;
      }
    }
  } else {
    const err45 = {
      instancePath,
      schemaPath: '#/type',
      keyword: 'type',
      params: { type: 'object' },
    };
    if (vErrors === null) {
      vErrors = [err45];
    } else {
      vErrors.push(err45);
    }
    errors++;
  }
  validate20.errors = vErrors;
  return errors === 0;
}
validate20.evaluated = { props: true, dynamicProps: false, dynamicItems: false };

export const result = validate21;
const schema36 = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:panelscribe:schema:result',
  title: 'Panelscribe result front matter',
  description: 'The YAML front matter of a file results/<id>.md. See docs/FORMAT.md.',
  type: 'object',
  required: ['id', 'title', 'figures', 'status', 'key_message'],
  properties: {
    id: {
      description: 'The result ID. It is the same as the file name without ".md".',
      $ref: '#/$defs/id',
    },
    title: { description: 'The heading of the Results sub-chapter.', type: 'string', minLength: 1 },
    figures: {
      description:
        'The IDs of the main figures of this result, in tab order. The list can be empty.',
      type: 'array',
      items: { $ref: '#/$defs/id' },
    },
    status: { description: 'The work status.', enum: ['idea', 'draft', 'final'] },
    key_message: {
      description: 'The key message of the card, in one line. It can be empty.',
      type: 'string',
    },
    no_results_heading: {
      description: 'True if the export must not write a Results heading for this result.',
      type: 'boolean',
    },
    todo: {
      description: 'A list of to-do items.',
      type: 'array',
      items: {
        type: 'object',
        required: ['text'],
        properties: {
          text: { description: 'The text of the to-do item.', type: 'string', minLength: 1 },
          done: { description: 'True if the to-do item is complete.', type: 'boolean' },
        },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
  $defs: {
    id: {
      description:
        'An ID: lowercase letters a to z, digits and single hyphens. It starts with a letter. Maximum 64 characters. Not a Windows reserved name.',
      type: 'string',
      maxLength: 64,
      pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
      not: {
        enum: [
          'con',
          'prn',
          'aux',
          'nul',
          'com1',
          'com2',
          'com3',
          'com4',
          'com5',
          'com6',
          'com7',
          'com8',
          'com9',
          'lpt1',
          'lpt2',
          'lpt3',
          'lpt4',
          'lpt5',
          'lpt6',
          'lpt7',
          'lpt8',
          'lpt9',
        ],
      },
    },
  },
};
const schema37 = {
  description:
    'An ID: lowercase letters a to z, digits and single hyphens. It starts with a letter. Maximum 64 characters. Not a Windows reserved name.',
  type: 'string',
  maxLength: 64,
  pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
  not: {
    enum: [
      'con',
      'prn',
      'aux',
      'nul',
      'com1',
      'com2',
      'com3',
      'com4',
      'com5',
      'com6',
      'com7',
      'com8',
      'com9',
      'lpt1',
      'lpt2',
      'lpt3',
      'lpt4',
      'lpt5',
      'lpt6',
      'lpt7',
      'lpt8',
      'lpt9',
    ],
  },
};

function validate21(
  data,
  { instancePath = '', parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
  /*# sourceURL="urn:panelscribe:schema:result" */ let vErrors = null;
  let errors = 0;
  const evaluated0 = validate21.evaluated;
  if (evaluated0.dynamicProps) {
    evaluated0.props = undefined;
  }
  if (evaluated0.dynamicItems) {
    evaluated0.items = undefined;
  }
  if (data && typeof data == 'object' && !Array.isArray(data)) {
    if (data.id === undefined) {
      const err0 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'id' },
      };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.title === undefined) {
      const err1 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'title' },
      };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    if (data.figures === undefined) {
      const err2 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'figures' },
      };
      if (vErrors === null) {
        vErrors = [err2];
      } else {
        vErrors.push(err2);
      }
      errors++;
    }
    if (data.status === undefined) {
      const err3 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'status' },
      };
      if (vErrors === null) {
        vErrors = [err3];
      } else {
        vErrors.push(err3);
      }
      errors++;
    }
    if (data.key_message === undefined) {
      const err4 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'key_message' },
      };
      if (vErrors === null) {
        vErrors = [err4];
      } else {
        vErrors.push(err4);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(
        key0 === 'id' ||
        key0 === 'title' ||
        key0 === 'figures' ||
        key0 === 'status' ||
        key0 === 'key_message' ||
        key0 === 'no_results_heading' ||
        key0 === 'todo'
      )) {
        const err5 = {
          instancePath,
          schemaPath: '#/additionalProperties',
          keyword: 'additionalProperties',
          params: { additionalProperty: key0 },
        };
        if (vErrors === null) {
          vErrors = [err5];
        } else {
          vErrors.push(err5);
        }
        errors++;
      }
    }
    if (data.id !== undefined) {
      let data0 = data.id;
      const _errs5 = errors;
      const _errs6 = errors;
      if (!(
        data0 === 'con' ||
        data0 === 'prn' ||
        data0 === 'aux' ||
        data0 === 'nul' ||
        data0 === 'com1' ||
        data0 === 'com2' ||
        data0 === 'com3' ||
        data0 === 'com4' ||
        data0 === 'com5' ||
        data0 === 'com6' ||
        data0 === 'com7' ||
        data0 === 'com8' ||
        data0 === 'com9' ||
        data0 === 'lpt1' ||
        data0 === 'lpt2' ||
        data0 === 'lpt3' ||
        data0 === 'lpt4' ||
        data0 === 'lpt5' ||
        data0 === 'lpt6' ||
        data0 === 'lpt7' ||
        data0 === 'lpt8' ||
        data0 === 'lpt9'
      )) {
        const err6 = {};
        if (vErrors === null) {
          vErrors = [err6];
        } else {
          vErrors.push(err6);
        }
        errors++;
      }
      var valid2 = _errs6 === errors;
      if (valid2) {
        const err7 = {
          instancePath: instancePath + '/id',
          schemaPath: '#/$defs/id/not',
          keyword: 'not',
          params: {},
        };
        if (vErrors === null) {
          vErrors = [err7];
        } else {
          vErrors.push(err7);
        }
        errors++;
      } else {
        errors = _errs5;
        if (vErrors !== null) {
          if (_errs5) {
            vErrors.length = _errs5;
          } else {
            vErrors = null;
          }
        }
      }
      if (typeof data0 === 'string') {
        if (data0.length > 64) {
          const err8 = {
            instancePath: instancePath + '/id',
            schemaPath: '#/$defs/id/maxLength',
            keyword: 'maxLength',
            params: { limit: 64 },
          };
          if (vErrors === null) {
            vErrors = [err8];
          } else {
            vErrors.push(err8);
          }
          errors++;
        }
        if (!pattern6.test(data0)) {
          const err9 = {
            instancePath: instancePath + '/id',
            schemaPath: '#/$defs/id/pattern',
            keyword: 'pattern',
            params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
          };
          if (vErrors === null) {
            vErrors = [err9];
          } else {
            vErrors.push(err9);
          }
          errors++;
        }
      } else {
        const err10 = {
          instancePath: instancePath + '/id',
          schemaPath: '#/$defs/id/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err10];
        } else {
          vErrors.push(err10);
        }
        errors++;
      }
    }
    if (data.title !== undefined) {
      let data1 = data.title;
      if (typeof data1 === 'string') {
        if (data1.length < 1) {
          const err11 = {
            instancePath: instancePath + '/title',
            schemaPath: '#/properties/title/minLength',
            keyword: 'minLength',
            params: { limit: 1 },
          };
          if (vErrors === null) {
            vErrors = [err11];
          } else {
            vErrors.push(err11);
          }
          errors++;
        }
      } else {
        const err12 = {
          instancePath: instancePath + '/title',
          schemaPath: '#/properties/title/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err12];
        } else {
          vErrors.push(err12);
        }
        errors++;
      }
    }
    if (data.figures !== undefined) {
      let data2 = data.figures;
      if (Array.isArray(data2)) {
        const len0 = data2.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data3 = data2[i0];
          const _errs14 = errors;
          const _errs15 = errors;
          if (!(
            data3 === 'con' ||
            data3 === 'prn' ||
            data3 === 'aux' ||
            data3 === 'nul' ||
            data3 === 'com1' ||
            data3 === 'com2' ||
            data3 === 'com3' ||
            data3 === 'com4' ||
            data3 === 'com5' ||
            data3 === 'com6' ||
            data3 === 'com7' ||
            data3 === 'com8' ||
            data3 === 'com9' ||
            data3 === 'lpt1' ||
            data3 === 'lpt2' ||
            data3 === 'lpt3' ||
            data3 === 'lpt4' ||
            data3 === 'lpt5' ||
            data3 === 'lpt6' ||
            data3 === 'lpt7' ||
            data3 === 'lpt8' ||
            data3 === 'lpt9'
          )) {
            const err13 = {};
            if (vErrors === null) {
              vErrors = [err13];
            } else {
              vErrors.push(err13);
            }
            errors++;
          }
          var valid6 = _errs15 === errors;
          if (valid6) {
            const err14 = {
              instancePath: instancePath + '/figures/' + i0,
              schemaPath: '#/$defs/id/not',
              keyword: 'not',
              params: {},
            };
            if (vErrors === null) {
              vErrors = [err14];
            } else {
              vErrors.push(err14);
            }
            errors++;
          } else {
            errors = _errs14;
            if (vErrors !== null) {
              if (_errs14) {
                vErrors.length = _errs14;
              } else {
                vErrors = null;
              }
            }
          }
          if (typeof data3 === 'string') {
            if (data3.length > 64) {
              const err15 = {
                instancePath: instancePath + '/figures/' + i0,
                schemaPath: '#/$defs/id/maxLength',
                keyword: 'maxLength',
                params: { limit: 64 },
              };
              if (vErrors === null) {
                vErrors = [err15];
              } else {
                vErrors.push(err15);
              }
              errors++;
            }
            if (!pattern6.test(data3)) {
              const err16 = {
                instancePath: instancePath + '/figures/' + i0,
                schemaPath: '#/$defs/id/pattern',
                keyword: 'pattern',
                params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
              };
              if (vErrors === null) {
                vErrors = [err16];
              } else {
                vErrors.push(err16);
              }
              errors++;
            }
          } else {
            const err17 = {
              instancePath: instancePath + '/figures/' + i0,
              schemaPath: '#/$defs/id/type',
              keyword: 'type',
              params: { type: 'string' },
            };
            if (vErrors === null) {
              vErrors = [err17];
            } else {
              vErrors.push(err17);
            }
            errors++;
          }
        }
      } else {
        const err18 = {
          instancePath: instancePath + '/figures',
          schemaPath: '#/properties/figures/type',
          keyword: 'type',
          params: { type: 'array' },
        };
        if (vErrors === null) {
          vErrors = [err18];
        } else {
          vErrors.push(err18);
        }
        errors++;
      }
    }
    if (data.status !== undefined) {
      let data4 = data.status;
      if (!(data4 === 'idea' || data4 === 'draft' || data4 === 'final')) {
        const err19 = {
          instancePath: instancePath + '/status',
          schemaPath: '#/properties/status/enum',
          keyword: 'enum',
          params: { allowedValues: schema36.properties.status.enum },
        };
        if (vErrors === null) {
          vErrors = [err19];
        } else {
          vErrors.push(err19);
        }
        errors++;
      }
    }
    if (data.key_message !== undefined) {
      if (typeof data.key_message !== 'string') {
        const err20 = {
          instancePath: instancePath + '/key_message',
          schemaPath: '#/properties/key_message/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err20];
        } else {
          vErrors.push(err20);
        }
        errors++;
      }
    }
    if (data.no_results_heading !== undefined) {
      if (typeof data.no_results_heading !== 'boolean') {
        const err21 = {
          instancePath: instancePath + '/no_results_heading',
          schemaPath: '#/properties/no_results_heading/type',
          keyword: 'type',
          params: { type: 'boolean' },
        };
        if (vErrors === null) {
          vErrors = [err21];
        } else {
          vErrors.push(err21);
        }
        errors++;
      }
    }
    if (data.todo !== undefined) {
      let data7 = data.todo;
      if (Array.isArray(data7)) {
        const len1 = data7.length;
        for (let i1 = 0; i1 < len1; i1++) {
          let data8 = data7[i1];
          if (data8 && typeof data8 == 'object' && !Array.isArray(data8)) {
            if (data8.text === undefined) {
              const err22 = {
                instancePath: instancePath + '/todo/' + i1,
                schemaPath: '#/properties/todo/items/required',
                keyword: 'required',
                params: { missingProperty: 'text' },
              };
              if (vErrors === null) {
                vErrors = [err22];
              } else {
                vErrors.push(err22);
              }
              errors++;
            }
            for (const key1 in data8) {
              if (!(key1 === 'text' || key1 === 'done')) {
                const err23 = {
                  instancePath: instancePath + '/todo/' + i1,
                  schemaPath: '#/properties/todo/items/additionalProperties',
                  keyword: 'additionalProperties',
                  params: { additionalProperty: key1 },
                };
                if (vErrors === null) {
                  vErrors = [err23];
                } else {
                  vErrors.push(err23);
                }
                errors++;
              }
            }
            if (data8.text !== undefined) {
              let data9 = data8.text;
              if (typeof data9 === 'string') {
                if (data9.length < 1) {
                  const err24 = {
                    instancePath: instancePath + '/todo/' + i1 + '/text',
                    schemaPath: '#/properties/todo/items/properties/text/minLength',
                    keyword: 'minLength',
                    params: { limit: 1 },
                  };
                  if (vErrors === null) {
                    vErrors = [err24];
                  } else {
                    vErrors.push(err24);
                  }
                  errors++;
                }
              } else {
                const err25 = {
                  instancePath: instancePath + '/todo/' + i1 + '/text',
                  schemaPath: '#/properties/todo/items/properties/text/type',
                  keyword: 'type',
                  params: { type: 'string' },
                };
                if (vErrors === null) {
                  vErrors = [err25];
                } else {
                  vErrors.push(err25);
                }
                errors++;
              }
            }
            if (data8.done !== undefined) {
              if (typeof data8.done !== 'boolean') {
                const err26 = {
                  instancePath: instancePath + '/todo/' + i1 + '/done',
                  schemaPath: '#/properties/todo/items/properties/done/type',
                  keyword: 'type',
                  params: { type: 'boolean' },
                };
                if (vErrors === null) {
                  vErrors = [err26];
                } else {
                  vErrors.push(err26);
                }
                errors++;
              }
            }
          } else {
            const err27 = {
              instancePath: instancePath + '/todo/' + i1,
              schemaPath: '#/properties/todo/items/type',
              keyword: 'type',
              params: { type: 'object' },
            };
            if (vErrors === null) {
              vErrors = [err27];
            } else {
              vErrors.push(err27);
            }
            errors++;
          }
        }
      } else {
        const err28 = {
          instancePath: instancePath + '/todo',
          schemaPath: '#/properties/todo/type',
          keyword: 'type',
          params: { type: 'array' },
        };
        if (vErrors === null) {
          vErrors = [err28];
        } else {
          vErrors.push(err28);
        }
        errors++;
      }
    }
  } else {
    const err29 = {
      instancePath,
      schemaPath: '#/type',
      keyword: 'type',
      params: { type: 'object' },
    };
    if (vErrors === null) {
      vErrors = [err29];
    } else {
      vErrors.push(err29);
    }
    errors++;
  }
  validate21.errors = vErrors;
  return errors === 0;
}
validate21.evaluated = { props: true, dynamicProps: false, dynamicItems: false };

export const figure = validate22;
const schema39 = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:panelscribe:schema:figure',
  title: 'Panelscribe figure file',
  description: 'The file figures/<id>/figure.yaml. See docs/FORMAT.md.',
  type: 'object',
  required: ['id', 'kind', 'status', 'panels'],
  properties: {
    id: { description: 'The ID. It is the same as the folder name.', $ref: '#/$defs/id' },
    kind: { description: 'The kind of the item.', enum: ['main', 'extended', 'supplementary'] },
    parent: {
      description:
        'The ID of a main figure. It attaches a supporting item to the Workspace of that figure. Only for the kinds extended and supplementary.',
      $ref: '#/$defs/nullable_id',
    },
    file: {
      description:
        'The file of the item, or null. A path relative to the folder that contains this file. Use forward slashes.',
      type: ['string', 'null'],
      minLength: 1,
    },
    source: {
      description: 'The source of the figure, or null.',
      type: ['object', 'null'],
      properties: {
        script: {
          description:
            'The script that makes the figure file. A path relative to the folder that contains this file. Use forward slashes.',
          type: 'string',
          minLength: 1,
        },
      },
      additionalProperties: false,
    },
    source_data: {
      description: 'The source data files of the figure.',
      type: 'array',
      items: {
        description: 'A path relative to the folder that contains this file. Use forward slashes.',
        type: 'string',
        minLength: 1,
      },
    },
    status: { description: 'The work status.', enum: ['idea', 'draft', 'final'] },
    todo: {
      description: 'A list of to-do items.',
      type: 'array',
      items: {
        type: 'object',
        required: ['text'],
        properties: {
          text: { description: 'The text of the to-do item.', type: 'string', minLength: 1 },
          done: { description: 'True if the to-do item is complete.', type: 'boolean' },
        },
        additionalProperties: false,
      },
    },
    panels: {
      description: 'The panels. This order gives the panel letters a, b, c.',
      type: 'array',
      items: { $ref: '#/$defs/panel' },
    },
  },
  additionalProperties: false,
  $defs: {
    id: {
      description:
        'An ID: lowercase letters a to z, digits and single hyphens. It starts with a letter. Maximum 64 characters. Not a Windows reserved name.',
      type: 'string',
      maxLength: 64,
      pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
      not: {
        enum: [
          'con',
          'prn',
          'aux',
          'nul',
          'com1',
          'com2',
          'com3',
          'com4',
          'com5',
          'com6',
          'com7',
          'com8',
          'com9',
          'lpt1',
          'lpt2',
          'lpt3',
          'lpt4',
          'lpt5',
          'lpt6',
          'lpt7',
          'lpt8',
          'lpt9',
        ],
      },
    },
    nullable_id: {
      description: 'An ID, or null.',
      type: ['string', 'null'],
      maxLength: 64,
      pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
      not: {
        enum: [
          'con',
          'prn',
          'aux',
          'nul',
          'com1',
          'com2',
          'com3',
          'com4',
          'com5',
          'com6',
          'com7',
          'com8',
          'com9',
          'lpt1',
          'lpt2',
          'lpt3',
          'lpt4',
          'lpt5',
          'lpt6',
          'lpt7',
          'lpt8',
          'lpt9',
        ],
      },
    },
    panel: {
      description: 'One panel.',
      type: 'object',
      required: ['id'],
      properties: {
        id: { description: 'The panel ID. It is unique in the figure.', $ref: '#/$defs/id' },
        box: {
          description:
            'The position of the panel in the figure: x, y, width, height. Each value is a fraction of the figure size, from 0 to 1.',
          type: 'array',
          items: { type: 'number', minimum: 0, maximum: 1 },
          minItems: 4,
          maxItems: 4,
        },
      },
      additionalProperties: false,
    },
  },
};
const schema40 = {
  description:
    'An ID: lowercase letters a to z, digits and single hyphens. It starts with a letter. Maximum 64 characters. Not a Windows reserved name.',
  type: 'string',
  maxLength: 64,
  pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
  not: {
    enum: [
      'con',
      'prn',
      'aux',
      'nul',
      'com1',
      'com2',
      'com3',
      'com4',
      'com5',
      'com6',
      'com7',
      'com8',
      'com9',
      'lpt1',
      'lpt2',
      'lpt3',
      'lpt4',
      'lpt5',
      'lpt6',
      'lpt7',
      'lpt8',
      'lpt9',
    ],
  },
};
const schema41 = {
  description: 'An ID, or null.',
  type: ['string', 'null'],
  maxLength: 64,
  pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
  not: {
    enum: [
      'con',
      'prn',
      'aux',
      'nul',
      'com1',
      'com2',
      'com3',
      'com4',
      'com5',
      'com6',
      'com7',
      'com8',
      'com9',
      'lpt1',
      'lpt2',
      'lpt3',
      'lpt4',
      'lpt5',
      'lpt6',
      'lpt7',
      'lpt8',
      'lpt9',
    ],
  },
};
const func1 = Object.prototype.hasOwnProperty;
const schema42 = {
  description: 'One panel.',
  type: 'object',
  required: ['id'],
  properties: {
    id: { description: 'The panel ID. It is unique in the figure.', $ref: '#/$defs/id' },
    box: {
      description:
        'The position of the panel in the figure: x, y, width, height. Each value is a fraction of the figure size, from 0 to 1.',
      type: 'array',
      items: { type: 'number', minimum: 0, maximum: 1 },
      minItems: 4,
      maxItems: 4,
    },
  },
  additionalProperties: false,
};

function validate23(
  data,
  { instancePath = '', parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
  let vErrors = null;
  let errors = 0;
  const evaluated0 = validate23.evaluated;
  if (evaluated0.dynamicProps) {
    evaluated0.props = undefined;
  }
  if (evaluated0.dynamicItems) {
    evaluated0.items = undefined;
  }
  if (data && typeof data == 'object' && !Array.isArray(data)) {
    if (data.id === undefined) {
      const err0 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'id' },
      };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(key0 === 'id' || key0 === 'box')) {
        const err1 = {
          instancePath,
          schemaPath: '#/additionalProperties',
          keyword: 'additionalProperties',
          params: { additionalProperty: key0 },
        };
        if (vErrors === null) {
          vErrors = [err1];
        } else {
          vErrors.push(err1);
        }
        errors++;
      }
    }
    if (data.id !== undefined) {
      let data0 = data.id;
      const _errs5 = errors;
      const _errs6 = errors;
      if (!(
        data0 === 'con' ||
        data0 === 'prn' ||
        data0 === 'aux' ||
        data0 === 'nul' ||
        data0 === 'com1' ||
        data0 === 'com2' ||
        data0 === 'com3' ||
        data0 === 'com4' ||
        data0 === 'com5' ||
        data0 === 'com6' ||
        data0 === 'com7' ||
        data0 === 'com8' ||
        data0 === 'com9' ||
        data0 === 'lpt1' ||
        data0 === 'lpt2' ||
        data0 === 'lpt3' ||
        data0 === 'lpt4' ||
        data0 === 'lpt5' ||
        data0 === 'lpt6' ||
        data0 === 'lpt7' ||
        data0 === 'lpt8' ||
        data0 === 'lpt9'
      )) {
        const err2 = {};
        if (vErrors === null) {
          vErrors = [err2];
        } else {
          vErrors.push(err2);
        }
        errors++;
      }
      var valid2 = _errs6 === errors;
      if (valid2) {
        const err3 = {
          instancePath: instancePath + '/id',
          schemaPath: '#/$defs/id/not',
          keyword: 'not',
          params: {},
        };
        if (vErrors === null) {
          vErrors = [err3];
        } else {
          vErrors.push(err3);
        }
        errors++;
      } else {
        errors = _errs5;
        if (vErrors !== null) {
          if (_errs5) {
            vErrors.length = _errs5;
          } else {
            vErrors = null;
          }
        }
      }
      if (typeof data0 === 'string') {
        if (data0.length > 64) {
          const err4 = {
            instancePath: instancePath + '/id',
            schemaPath: '#/$defs/id/maxLength',
            keyword: 'maxLength',
            params: { limit: 64 },
          };
          if (vErrors === null) {
            vErrors = [err4];
          } else {
            vErrors.push(err4);
          }
          errors++;
        }
        if (!pattern6.test(data0)) {
          const err5 = {
            instancePath: instancePath + '/id',
            schemaPath: '#/$defs/id/pattern',
            keyword: 'pattern',
            params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
          };
          if (vErrors === null) {
            vErrors = [err5];
          } else {
            vErrors.push(err5);
          }
          errors++;
        }
      } else {
        const err6 = {
          instancePath: instancePath + '/id',
          schemaPath: '#/$defs/id/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err6];
        } else {
          vErrors.push(err6);
        }
        errors++;
      }
    }
    if (data.box !== undefined) {
      let data1 = data.box;
      if (Array.isArray(data1)) {
        if (data1.length > 4) {
          const err7 = {
            instancePath: instancePath + '/box',
            schemaPath: '#/properties/box/maxItems',
            keyword: 'maxItems',
            params: { limit: 4 },
          };
          if (vErrors === null) {
            vErrors = [err7];
          } else {
            vErrors.push(err7);
          }
          errors++;
        }
        if (data1.length < 4) {
          const err8 = {
            instancePath: instancePath + '/box',
            schemaPath: '#/properties/box/minItems',
            keyword: 'minItems',
            params: { limit: 4 },
          };
          if (vErrors === null) {
            vErrors = [err8];
          } else {
            vErrors.push(err8);
          }
          errors++;
        }
        const len0 = data1.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data2 = data1[i0];
          if (typeof data2 == 'number' && isFinite(data2)) {
            if (data2 > 1 || isNaN(data2)) {
              const err9 = {
                instancePath: instancePath + '/box/' + i0,
                schemaPath: '#/properties/box/items/maximum',
                keyword: 'maximum',
                params: { comparison: '<=', limit: 1 },
              };
              if (vErrors === null) {
                vErrors = [err9];
              } else {
                vErrors.push(err9);
              }
              errors++;
            }
            if (data2 < 0 || isNaN(data2)) {
              const err10 = {
                instancePath: instancePath + '/box/' + i0,
                schemaPath: '#/properties/box/items/minimum',
                keyword: 'minimum',
                params: { comparison: '>=', limit: 0 },
              };
              if (vErrors === null) {
                vErrors = [err10];
              } else {
                vErrors.push(err10);
              }
              errors++;
            }
          } else {
            const err11 = {
              instancePath: instancePath + '/box/' + i0,
              schemaPath: '#/properties/box/items/type',
              keyword: 'type',
              params: { type: 'number' },
            };
            if (vErrors === null) {
              vErrors = [err11];
            } else {
              vErrors.push(err11);
            }
            errors++;
          }
        }
      } else {
        const err12 = {
          instancePath: instancePath + '/box',
          schemaPath: '#/properties/box/type',
          keyword: 'type',
          params: { type: 'array' },
        };
        if (vErrors === null) {
          vErrors = [err12];
        } else {
          vErrors.push(err12);
        }
        errors++;
      }
    }
  } else {
    const err13 = {
      instancePath,
      schemaPath: '#/type',
      keyword: 'type',
      params: { type: 'object' },
    };
    if (vErrors === null) {
      vErrors = [err13];
    } else {
      vErrors.push(err13);
    }
    errors++;
  }
  validate23.errors = vErrors;
  return errors === 0;
}
validate23.evaluated = { props: true, dynamicProps: false, dynamicItems: false };

function validate22(
  data,
  { instancePath = '', parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
  /*# sourceURL="urn:panelscribe:schema:figure" */ let vErrors = null;
  let errors = 0;
  const evaluated0 = validate22.evaluated;
  if (evaluated0.dynamicProps) {
    evaluated0.props = undefined;
  }
  if (evaluated0.dynamicItems) {
    evaluated0.items = undefined;
  }
  if (data && typeof data == 'object' && !Array.isArray(data)) {
    if (data.id === undefined) {
      const err0 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'id' },
      };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.kind === undefined) {
      const err1 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'kind' },
      };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    if (data.status === undefined) {
      const err2 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'status' },
      };
      if (vErrors === null) {
        vErrors = [err2];
      } else {
        vErrors.push(err2);
      }
      errors++;
    }
    if (data.panels === undefined) {
      const err3 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'panels' },
      };
      if (vErrors === null) {
        vErrors = [err3];
      } else {
        vErrors.push(err3);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!func1.call(schema39.properties, key0)) {
        const err4 = {
          instancePath,
          schemaPath: '#/additionalProperties',
          keyword: 'additionalProperties',
          params: { additionalProperty: key0 },
        };
        if (vErrors === null) {
          vErrors = [err4];
        } else {
          vErrors.push(err4);
        }
        errors++;
      }
    }
    if (data.id !== undefined) {
      let data0 = data.id;
      const _errs5 = errors;
      const _errs6 = errors;
      if (!(
        data0 === 'con' ||
        data0 === 'prn' ||
        data0 === 'aux' ||
        data0 === 'nul' ||
        data0 === 'com1' ||
        data0 === 'com2' ||
        data0 === 'com3' ||
        data0 === 'com4' ||
        data0 === 'com5' ||
        data0 === 'com6' ||
        data0 === 'com7' ||
        data0 === 'com8' ||
        data0 === 'com9' ||
        data0 === 'lpt1' ||
        data0 === 'lpt2' ||
        data0 === 'lpt3' ||
        data0 === 'lpt4' ||
        data0 === 'lpt5' ||
        data0 === 'lpt6' ||
        data0 === 'lpt7' ||
        data0 === 'lpt8' ||
        data0 === 'lpt9'
      )) {
        const err5 = {};
        if (vErrors === null) {
          vErrors = [err5];
        } else {
          vErrors.push(err5);
        }
        errors++;
      }
      var valid2 = _errs6 === errors;
      if (valid2) {
        const err6 = {
          instancePath: instancePath + '/id',
          schemaPath: '#/$defs/id/not',
          keyword: 'not',
          params: {},
        };
        if (vErrors === null) {
          vErrors = [err6];
        } else {
          vErrors.push(err6);
        }
        errors++;
      } else {
        errors = _errs5;
        if (vErrors !== null) {
          if (_errs5) {
            vErrors.length = _errs5;
          } else {
            vErrors = null;
          }
        }
      }
      if (typeof data0 === 'string') {
        if (data0.length > 64) {
          const err7 = {
            instancePath: instancePath + '/id',
            schemaPath: '#/$defs/id/maxLength',
            keyword: 'maxLength',
            params: { limit: 64 },
          };
          if (vErrors === null) {
            vErrors = [err7];
          } else {
            vErrors.push(err7);
          }
          errors++;
        }
        if (!pattern6.test(data0)) {
          const err8 = {
            instancePath: instancePath + '/id',
            schemaPath: '#/$defs/id/pattern',
            keyword: 'pattern',
            params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
          };
          if (vErrors === null) {
            vErrors = [err8];
          } else {
            vErrors.push(err8);
          }
          errors++;
        }
      } else {
        const err9 = {
          instancePath: instancePath + '/id',
          schemaPath: '#/$defs/id/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err9];
        } else {
          vErrors.push(err9);
        }
        errors++;
      }
    }
    if (data.kind !== undefined) {
      let data1 = data.kind;
      if (!(data1 === 'main' || data1 === 'extended' || data1 === 'supplementary')) {
        const err10 = {
          instancePath: instancePath + '/kind',
          schemaPath: '#/properties/kind/enum',
          keyword: 'enum',
          params: { allowedValues: schema39.properties.kind.enum },
        };
        if (vErrors === null) {
          vErrors = [err10];
        } else {
          vErrors.push(err10);
        }
        errors++;
      }
    }
    if (data.parent !== undefined) {
      let data2 = data.parent;
      if (typeof data2 !== 'string' && data2 !== null) {
        const err11 = {
          instancePath: instancePath + '/parent',
          schemaPath: '#/$defs/nullable_id/type',
          keyword: 'type',
          params: { type: schema41.type },
        };
        if (vErrors === null) {
          vErrors = [err11];
        } else {
          vErrors.push(err11);
        }
        errors++;
      }
      const _errs11 = errors;
      const _errs12 = errors;
      if (!(
        data2 === 'con' ||
        data2 === 'prn' ||
        data2 === 'aux' ||
        data2 === 'nul' ||
        data2 === 'com1' ||
        data2 === 'com2' ||
        data2 === 'com3' ||
        data2 === 'com4' ||
        data2 === 'com5' ||
        data2 === 'com6' ||
        data2 === 'com7' ||
        data2 === 'com8' ||
        data2 === 'com9' ||
        data2 === 'lpt1' ||
        data2 === 'lpt2' ||
        data2 === 'lpt3' ||
        data2 === 'lpt4' ||
        data2 === 'lpt5' ||
        data2 === 'lpt6' ||
        data2 === 'lpt7' ||
        data2 === 'lpt8' ||
        data2 === 'lpt9'
      )) {
        const err12 = {};
        if (vErrors === null) {
          vErrors = [err12];
        } else {
          vErrors.push(err12);
        }
        errors++;
      }
      var valid4 = _errs12 === errors;
      if (valid4) {
        const err13 = {
          instancePath: instancePath + '/parent',
          schemaPath: '#/$defs/nullable_id/not',
          keyword: 'not',
          params: {},
        };
        if (vErrors === null) {
          vErrors = [err13];
        } else {
          vErrors.push(err13);
        }
        errors++;
      } else {
        errors = _errs11;
        if (vErrors !== null) {
          if (_errs11) {
            vErrors.length = _errs11;
          } else {
            vErrors = null;
          }
        }
      }
      if (typeof data2 === 'string') {
        if (data2.length > 64) {
          const err14 = {
            instancePath: instancePath + '/parent',
            schemaPath: '#/$defs/nullable_id/maxLength',
            keyword: 'maxLength',
            params: { limit: 64 },
          };
          if (vErrors === null) {
            vErrors = [err14];
          } else {
            vErrors.push(err14);
          }
          errors++;
        }
        if (!pattern6.test(data2)) {
          const err15 = {
            instancePath: instancePath + '/parent',
            schemaPath: '#/$defs/nullable_id/pattern',
            keyword: 'pattern',
            params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
          };
          if (vErrors === null) {
            vErrors = [err15];
          } else {
            vErrors.push(err15);
          }
          errors++;
        }
      }
    }
    if (data.file !== undefined) {
      let data3 = data.file;
      if (typeof data3 !== 'string' && data3 !== null) {
        const err16 = {
          instancePath: instancePath + '/file',
          schemaPath: '#/properties/file/type',
          keyword: 'type',
          params: { type: schema39.properties.file.type },
        };
        if (vErrors === null) {
          vErrors = [err16];
        } else {
          vErrors.push(err16);
        }
        errors++;
      }
      if (typeof data3 === 'string') {
        if (data3.length < 1) {
          const err17 = {
            instancePath: instancePath + '/file',
            schemaPath: '#/properties/file/minLength',
            keyword: 'minLength',
            params: { limit: 1 },
          };
          if (vErrors === null) {
            vErrors = [err17];
          } else {
            vErrors.push(err17);
          }
          errors++;
        }
      }
    }
    if (data.source !== undefined) {
      let data4 = data.source;
      if (!(data4 && typeof data4 == 'object' && !Array.isArray(data4)) && data4 !== null) {
        const err18 = {
          instancePath: instancePath + '/source',
          schemaPath: '#/properties/source/type',
          keyword: 'type',
          params: { type: schema39.properties.source.type },
        };
        if (vErrors === null) {
          vErrors = [err18];
        } else {
          vErrors.push(err18);
        }
        errors++;
      }
      if (data4 && typeof data4 == 'object' && !Array.isArray(data4)) {
        for (const key1 in data4) {
          if (!(key1 === 'script')) {
            const err19 = {
              instancePath: instancePath + '/source',
              schemaPath: '#/properties/source/additionalProperties',
              keyword: 'additionalProperties',
              params: { additionalProperty: key1 },
            };
            if (vErrors === null) {
              vErrors = [err19];
            } else {
              vErrors.push(err19);
            }
            errors++;
          }
        }
        if (data4.script !== undefined) {
          let data5 = data4.script;
          if (typeof data5 === 'string') {
            if (data5.length < 1) {
              const err20 = {
                instancePath: instancePath + '/source/script',
                schemaPath: '#/properties/source/properties/script/minLength',
                keyword: 'minLength',
                params: { limit: 1 },
              };
              if (vErrors === null) {
                vErrors = [err20];
              } else {
                vErrors.push(err20);
              }
              errors++;
            }
          } else {
            const err21 = {
              instancePath: instancePath + '/source/script',
              schemaPath: '#/properties/source/properties/script/type',
              keyword: 'type',
              params: { type: 'string' },
            };
            if (vErrors === null) {
              vErrors = [err21];
            } else {
              vErrors.push(err21);
            }
            errors++;
          }
        }
      }
    }
    if (data.source_data !== undefined) {
      let data6 = data.source_data;
      if (Array.isArray(data6)) {
        const len0 = data6.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data7 = data6[i0];
          if (typeof data7 === 'string') {
            if (data7.length < 1) {
              const err22 = {
                instancePath: instancePath + '/source_data/' + i0,
                schemaPath: '#/properties/source_data/items/minLength',
                keyword: 'minLength',
                params: { limit: 1 },
              };
              if (vErrors === null) {
                vErrors = [err22];
              } else {
                vErrors.push(err22);
              }
              errors++;
            }
          } else {
            const err23 = {
              instancePath: instancePath + '/source_data/' + i0,
              schemaPath: '#/properties/source_data/items/type',
              keyword: 'type',
              params: { type: 'string' },
            };
            if (vErrors === null) {
              vErrors = [err23];
            } else {
              vErrors.push(err23);
            }
            errors++;
          }
        }
      } else {
        const err24 = {
          instancePath: instancePath + '/source_data',
          schemaPath: '#/properties/source_data/type',
          keyword: 'type',
          params: { type: 'array' },
        };
        if (vErrors === null) {
          vErrors = [err24];
        } else {
          vErrors.push(err24);
        }
        errors++;
      }
    }
    if (data.status !== undefined) {
      let data8 = data.status;
      if (!(data8 === 'idea' || data8 === 'draft' || data8 === 'final')) {
        const err25 = {
          instancePath: instancePath + '/status',
          schemaPath: '#/properties/status/enum',
          keyword: 'enum',
          params: { allowedValues: schema39.properties.status.enum },
        };
        if (vErrors === null) {
          vErrors = [err25];
        } else {
          vErrors.push(err25);
        }
        errors++;
      }
    }
    if (data.todo !== undefined) {
      let data9 = data.todo;
      if (Array.isArray(data9)) {
        const len1 = data9.length;
        for (let i1 = 0; i1 < len1; i1++) {
          let data10 = data9[i1];
          if (data10 && typeof data10 == 'object' && !Array.isArray(data10)) {
            if (data10.text === undefined) {
              const err26 = {
                instancePath: instancePath + '/todo/' + i1,
                schemaPath: '#/properties/todo/items/required',
                keyword: 'required',
                params: { missingProperty: 'text' },
              };
              if (vErrors === null) {
                vErrors = [err26];
              } else {
                vErrors.push(err26);
              }
              errors++;
            }
            for (const key2 in data10) {
              if (!(key2 === 'text' || key2 === 'done')) {
                const err27 = {
                  instancePath: instancePath + '/todo/' + i1,
                  schemaPath: '#/properties/todo/items/additionalProperties',
                  keyword: 'additionalProperties',
                  params: { additionalProperty: key2 },
                };
                if (vErrors === null) {
                  vErrors = [err27];
                } else {
                  vErrors.push(err27);
                }
                errors++;
              }
            }
            if (data10.text !== undefined) {
              let data11 = data10.text;
              if (typeof data11 === 'string') {
                if (data11.length < 1) {
                  const err28 = {
                    instancePath: instancePath + '/todo/' + i1 + '/text',
                    schemaPath: '#/properties/todo/items/properties/text/minLength',
                    keyword: 'minLength',
                    params: { limit: 1 },
                  };
                  if (vErrors === null) {
                    vErrors = [err28];
                  } else {
                    vErrors.push(err28);
                  }
                  errors++;
                }
              } else {
                const err29 = {
                  instancePath: instancePath + '/todo/' + i1 + '/text',
                  schemaPath: '#/properties/todo/items/properties/text/type',
                  keyword: 'type',
                  params: { type: 'string' },
                };
                if (vErrors === null) {
                  vErrors = [err29];
                } else {
                  vErrors.push(err29);
                }
                errors++;
              }
            }
            if (data10.done !== undefined) {
              if (typeof data10.done !== 'boolean') {
                const err30 = {
                  instancePath: instancePath + '/todo/' + i1 + '/done',
                  schemaPath: '#/properties/todo/items/properties/done/type',
                  keyword: 'type',
                  params: { type: 'boolean' },
                };
                if (vErrors === null) {
                  vErrors = [err30];
                } else {
                  vErrors.push(err30);
                }
                errors++;
              }
            }
          } else {
            const err31 = {
              instancePath: instancePath + '/todo/' + i1,
              schemaPath: '#/properties/todo/items/type',
              keyword: 'type',
              params: { type: 'object' },
            };
            if (vErrors === null) {
              vErrors = [err31];
            } else {
              vErrors.push(err31);
            }
            errors++;
          }
        }
      } else {
        const err32 = {
          instancePath: instancePath + '/todo',
          schemaPath: '#/properties/todo/type',
          keyword: 'type',
          params: { type: 'array' },
        };
        if (vErrors === null) {
          vErrors = [err32];
        } else {
          vErrors.push(err32);
        }
        errors++;
      }
    }
    if (data.panels !== undefined) {
      let data13 = data.panels;
      if (Array.isArray(data13)) {
        const len2 = data13.length;
        for (let i2 = 0; i2 < len2; i2++) {
          if (
            !validate23(data13[i2], {
              instancePath: instancePath + '/panels/' + i2,
              parentData: data13,
              parentDataProperty: i2,
              rootData,
              dynamicAnchors,
            })
          ) {
            vErrors = vErrors === null ? validate23.errors : vErrors.concat(validate23.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err33 = {
          instancePath: instancePath + '/panels',
          schemaPath: '#/properties/panels/type',
          keyword: 'type',
          params: { type: 'array' },
        };
        if (vErrors === null) {
          vErrors = [err33];
        } else {
          vErrors.push(err33);
        }
        errors++;
      }
    }
  } else {
    const err34 = {
      instancePath,
      schemaPath: '#/type',
      keyword: 'type',
      params: { type: 'object' },
    };
    if (vErrors === null) {
      vErrors = [err34];
    } else {
      vErrors.push(err34);
    }
    errors++;
  }
  validate22.errors = vErrors;
  return errors === 0;
}
validate22.evaluated = { props: true, dynamicProps: false, dynamicItems: false };

export const table = validate25;
const schema44 = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:panelscribe:schema:table',
  title: 'Panelscribe table file',
  description: 'The file tables/<id>/table.yaml. See docs/FORMAT.md.',
  type: 'object',
  required: ['id', 'kind', 'status'],
  properties: {
    id: { description: 'The ID. It is the same as the folder name.', $ref: '#/$defs/id' },
    kind: { description: 'The kind of the item.', enum: ['main', 'extended', 'supplementary'] },
    parent: {
      description:
        'The ID of a main figure. It attaches a supporting item to the Workspace of that figure. Only for the kinds extended and supplementary.',
      $ref: '#/$defs/nullable_id',
    },
    file: {
      description:
        'The table data file (CSV or Markdown), or null. A path relative to the folder that contains this file. Use forward slashes.',
      type: ['string', 'null'],
      minLength: 1,
    },
    status: { description: 'The work status.', enum: ['idea', 'draft', 'final'] },
    todo: {
      description: 'A list of to-do items.',
      type: 'array',
      items: {
        type: 'object',
        required: ['text'],
        properties: {
          text: { description: 'The text of the to-do item.', type: 'string', minLength: 1 },
          done: { description: 'True if the to-do item is complete.', type: 'boolean' },
        },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
  $defs: {
    id: {
      description:
        'An ID: lowercase letters a to z, digits and single hyphens. It starts with a letter. Maximum 64 characters. Not a Windows reserved name.',
      type: 'string',
      maxLength: 64,
      pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
      not: {
        enum: [
          'con',
          'prn',
          'aux',
          'nul',
          'com1',
          'com2',
          'com3',
          'com4',
          'com5',
          'com6',
          'com7',
          'com8',
          'com9',
          'lpt1',
          'lpt2',
          'lpt3',
          'lpt4',
          'lpt5',
          'lpt6',
          'lpt7',
          'lpt8',
          'lpt9',
        ],
      },
    },
    nullable_id: {
      description: 'An ID, or null.',
      type: ['string', 'null'],
      maxLength: 64,
      pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
      not: {
        enum: [
          'con',
          'prn',
          'aux',
          'nul',
          'com1',
          'com2',
          'com3',
          'com4',
          'com5',
          'com6',
          'com7',
          'com8',
          'com9',
          'lpt1',
          'lpt2',
          'lpt3',
          'lpt4',
          'lpt5',
          'lpt6',
          'lpt7',
          'lpt8',
          'lpt9',
        ],
      },
    },
  },
};
const schema45 = {
  description:
    'An ID: lowercase letters a to z, digits and single hyphens. It starts with a letter. Maximum 64 characters. Not a Windows reserved name.',
  type: 'string',
  maxLength: 64,
  pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
  not: {
    enum: [
      'con',
      'prn',
      'aux',
      'nul',
      'com1',
      'com2',
      'com3',
      'com4',
      'com5',
      'com6',
      'com7',
      'com8',
      'com9',
      'lpt1',
      'lpt2',
      'lpt3',
      'lpt4',
      'lpt5',
      'lpt6',
      'lpt7',
      'lpt8',
      'lpt9',
    ],
  },
};
const schema46 = {
  description: 'An ID, or null.',
  type: ['string', 'null'],
  maxLength: 64,
  pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
  not: {
    enum: [
      'con',
      'prn',
      'aux',
      'nul',
      'com1',
      'com2',
      'com3',
      'com4',
      'com5',
      'com6',
      'com7',
      'com8',
      'com9',
      'lpt1',
      'lpt2',
      'lpt3',
      'lpt4',
      'lpt5',
      'lpt6',
      'lpt7',
      'lpt8',
      'lpt9',
    ],
  },
};

function validate25(
  data,
  { instancePath = '', parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
  /*# sourceURL="urn:panelscribe:schema:table" */ let vErrors = null;
  let errors = 0;
  const evaluated0 = validate25.evaluated;
  if (evaluated0.dynamicProps) {
    evaluated0.props = undefined;
  }
  if (evaluated0.dynamicItems) {
    evaluated0.items = undefined;
  }
  if (data && typeof data == 'object' && !Array.isArray(data)) {
    if (data.id === undefined) {
      const err0 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'id' },
      };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.kind === undefined) {
      const err1 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'kind' },
      };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    if (data.status === undefined) {
      const err2 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'status' },
      };
      if (vErrors === null) {
        vErrors = [err2];
      } else {
        vErrors.push(err2);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(
        key0 === 'id' ||
        key0 === 'kind' ||
        key0 === 'parent' ||
        key0 === 'file' ||
        key0 === 'status' ||
        key0 === 'todo'
      )) {
        const err3 = {
          instancePath,
          schemaPath: '#/additionalProperties',
          keyword: 'additionalProperties',
          params: { additionalProperty: key0 },
        };
        if (vErrors === null) {
          vErrors = [err3];
        } else {
          vErrors.push(err3);
        }
        errors++;
      }
    }
    if (data.id !== undefined) {
      let data0 = data.id;
      const _errs5 = errors;
      const _errs6 = errors;
      if (!(
        data0 === 'con' ||
        data0 === 'prn' ||
        data0 === 'aux' ||
        data0 === 'nul' ||
        data0 === 'com1' ||
        data0 === 'com2' ||
        data0 === 'com3' ||
        data0 === 'com4' ||
        data0 === 'com5' ||
        data0 === 'com6' ||
        data0 === 'com7' ||
        data0 === 'com8' ||
        data0 === 'com9' ||
        data0 === 'lpt1' ||
        data0 === 'lpt2' ||
        data0 === 'lpt3' ||
        data0 === 'lpt4' ||
        data0 === 'lpt5' ||
        data0 === 'lpt6' ||
        data0 === 'lpt7' ||
        data0 === 'lpt8' ||
        data0 === 'lpt9'
      )) {
        const err4 = {};
        if (vErrors === null) {
          vErrors = [err4];
        } else {
          vErrors.push(err4);
        }
        errors++;
      }
      var valid2 = _errs6 === errors;
      if (valid2) {
        const err5 = {
          instancePath: instancePath + '/id',
          schemaPath: '#/$defs/id/not',
          keyword: 'not',
          params: {},
        };
        if (vErrors === null) {
          vErrors = [err5];
        } else {
          vErrors.push(err5);
        }
        errors++;
      } else {
        errors = _errs5;
        if (vErrors !== null) {
          if (_errs5) {
            vErrors.length = _errs5;
          } else {
            vErrors = null;
          }
        }
      }
      if (typeof data0 === 'string') {
        if (data0.length > 64) {
          const err6 = {
            instancePath: instancePath + '/id',
            schemaPath: '#/$defs/id/maxLength',
            keyword: 'maxLength',
            params: { limit: 64 },
          };
          if (vErrors === null) {
            vErrors = [err6];
          } else {
            vErrors.push(err6);
          }
          errors++;
        }
        if (!pattern6.test(data0)) {
          const err7 = {
            instancePath: instancePath + '/id',
            schemaPath: '#/$defs/id/pattern',
            keyword: 'pattern',
            params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
          };
          if (vErrors === null) {
            vErrors = [err7];
          } else {
            vErrors.push(err7);
          }
          errors++;
        }
      } else {
        const err8 = {
          instancePath: instancePath + '/id',
          schemaPath: '#/$defs/id/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err8];
        } else {
          vErrors.push(err8);
        }
        errors++;
      }
    }
    if (data.kind !== undefined) {
      let data1 = data.kind;
      if (!(data1 === 'main' || data1 === 'extended' || data1 === 'supplementary')) {
        const err9 = {
          instancePath: instancePath + '/kind',
          schemaPath: '#/properties/kind/enum',
          keyword: 'enum',
          params: { allowedValues: schema44.properties.kind.enum },
        };
        if (vErrors === null) {
          vErrors = [err9];
        } else {
          vErrors.push(err9);
        }
        errors++;
      }
    }
    if (data.parent !== undefined) {
      let data2 = data.parent;
      if (typeof data2 !== 'string' && data2 !== null) {
        const err10 = {
          instancePath: instancePath + '/parent',
          schemaPath: '#/$defs/nullable_id/type',
          keyword: 'type',
          params: { type: schema46.type },
        };
        if (vErrors === null) {
          vErrors = [err10];
        } else {
          vErrors.push(err10);
        }
        errors++;
      }
      const _errs11 = errors;
      const _errs12 = errors;
      if (!(
        data2 === 'con' ||
        data2 === 'prn' ||
        data2 === 'aux' ||
        data2 === 'nul' ||
        data2 === 'com1' ||
        data2 === 'com2' ||
        data2 === 'com3' ||
        data2 === 'com4' ||
        data2 === 'com5' ||
        data2 === 'com6' ||
        data2 === 'com7' ||
        data2 === 'com8' ||
        data2 === 'com9' ||
        data2 === 'lpt1' ||
        data2 === 'lpt2' ||
        data2 === 'lpt3' ||
        data2 === 'lpt4' ||
        data2 === 'lpt5' ||
        data2 === 'lpt6' ||
        data2 === 'lpt7' ||
        data2 === 'lpt8' ||
        data2 === 'lpt9'
      )) {
        const err11 = {};
        if (vErrors === null) {
          vErrors = [err11];
        } else {
          vErrors.push(err11);
        }
        errors++;
      }
      var valid4 = _errs12 === errors;
      if (valid4) {
        const err12 = {
          instancePath: instancePath + '/parent',
          schemaPath: '#/$defs/nullable_id/not',
          keyword: 'not',
          params: {},
        };
        if (vErrors === null) {
          vErrors = [err12];
        } else {
          vErrors.push(err12);
        }
        errors++;
      } else {
        errors = _errs11;
        if (vErrors !== null) {
          if (_errs11) {
            vErrors.length = _errs11;
          } else {
            vErrors = null;
          }
        }
      }
      if (typeof data2 === 'string') {
        if (data2.length > 64) {
          const err13 = {
            instancePath: instancePath + '/parent',
            schemaPath: '#/$defs/nullable_id/maxLength',
            keyword: 'maxLength',
            params: { limit: 64 },
          };
          if (vErrors === null) {
            vErrors = [err13];
          } else {
            vErrors.push(err13);
          }
          errors++;
        }
        if (!pattern6.test(data2)) {
          const err14 = {
            instancePath: instancePath + '/parent',
            schemaPath: '#/$defs/nullable_id/pattern',
            keyword: 'pattern',
            params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
          };
          if (vErrors === null) {
            vErrors = [err14];
          } else {
            vErrors.push(err14);
          }
          errors++;
        }
      }
    }
    if (data.file !== undefined) {
      let data3 = data.file;
      if (typeof data3 !== 'string' && data3 !== null) {
        const err15 = {
          instancePath: instancePath + '/file',
          schemaPath: '#/properties/file/type',
          keyword: 'type',
          params: { type: schema44.properties.file.type },
        };
        if (vErrors === null) {
          vErrors = [err15];
        } else {
          vErrors.push(err15);
        }
        errors++;
      }
      if (typeof data3 === 'string') {
        if (data3.length < 1) {
          const err16 = {
            instancePath: instancePath + '/file',
            schemaPath: '#/properties/file/minLength',
            keyword: 'minLength',
            params: { limit: 1 },
          };
          if (vErrors === null) {
            vErrors = [err16];
          } else {
            vErrors.push(err16);
          }
          errors++;
        }
      }
    }
    if (data.status !== undefined) {
      let data4 = data.status;
      if (!(data4 === 'idea' || data4 === 'draft' || data4 === 'final')) {
        const err17 = {
          instancePath: instancePath + '/status',
          schemaPath: '#/properties/status/enum',
          keyword: 'enum',
          params: { allowedValues: schema44.properties.status.enum },
        };
        if (vErrors === null) {
          vErrors = [err17];
        } else {
          vErrors.push(err17);
        }
        errors++;
      }
    }
    if (data.todo !== undefined) {
      let data5 = data.todo;
      if (Array.isArray(data5)) {
        const len0 = data5.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data6 = data5[i0];
          if (data6 && typeof data6 == 'object' && !Array.isArray(data6)) {
            if (data6.text === undefined) {
              const err18 = {
                instancePath: instancePath + '/todo/' + i0,
                schemaPath: '#/properties/todo/items/required',
                keyword: 'required',
                params: { missingProperty: 'text' },
              };
              if (vErrors === null) {
                vErrors = [err18];
              } else {
                vErrors.push(err18);
              }
              errors++;
            }
            for (const key1 in data6) {
              if (!(key1 === 'text' || key1 === 'done')) {
                const err19 = {
                  instancePath: instancePath + '/todo/' + i0,
                  schemaPath: '#/properties/todo/items/additionalProperties',
                  keyword: 'additionalProperties',
                  params: { additionalProperty: key1 },
                };
                if (vErrors === null) {
                  vErrors = [err19];
                } else {
                  vErrors.push(err19);
                }
                errors++;
              }
            }
            if (data6.text !== undefined) {
              let data7 = data6.text;
              if (typeof data7 === 'string') {
                if (data7.length < 1) {
                  const err20 = {
                    instancePath: instancePath + '/todo/' + i0 + '/text',
                    schemaPath: '#/properties/todo/items/properties/text/minLength',
                    keyword: 'minLength',
                    params: { limit: 1 },
                  };
                  if (vErrors === null) {
                    vErrors = [err20];
                  } else {
                    vErrors.push(err20);
                  }
                  errors++;
                }
              } else {
                const err21 = {
                  instancePath: instancePath + '/todo/' + i0 + '/text',
                  schemaPath: '#/properties/todo/items/properties/text/type',
                  keyword: 'type',
                  params: { type: 'string' },
                };
                if (vErrors === null) {
                  vErrors = [err21];
                } else {
                  vErrors.push(err21);
                }
                errors++;
              }
            }
            if (data6.done !== undefined) {
              if (typeof data6.done !== 'boolean') {
                const err22 = {
                  instancePath: instancePath + '/todo/' + i0 + '/done',
                  schemaPath: '#/properties/todo/items/properties/done/type',
                  keyword: 'type',
                  params: { type: 'boolean' },
                };
                if (vErrors === null) {
                  vErrors = [err22];
                } else {
                  vErrors.push(err22);
                }
                errors++;
              }
            }
          } else {
            const err23 = {
              instancePath: instancePath + '/todo/' + i0,
              schemaPath: '#/properties/todo/items/type',
              keyword: 'type',
              params: { type: 'object' },
            };
            if (vErrors === null) {
              vErrors = [err23];
            } else {
              vErrors.push(err23);
            }
            errors++;
          }
        }
      } else {
        const err24 = {
          instancePath: instancePath + '/todo',
          schemaPath: '#/properties/todo/type',
          keyword: 'type',
          params: { type: 'array' },
        };
        if (vErrors === null) {
          vErrors = [err24];
        } else {
          vErrors.push(err24);
        }
        errors++;
      }
    }
  } else {
    const err25 = {
      instancePath,
      schemaPath: '#/type',
      keyword: 'type',
      params: { type: 'object' },
    };
    if (vErrors === null) {
      vErrors = [err25];
    } else {
      vErrors.push(err25);
    }
    errors++;
  }
  validate25.errors = vErrors;
  return errors === 0;
}
validate25.evaluated = { props: true, dynamicProps: false, dynamicItems: false };

export const referencesLock = validate26;
const schema47 = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:panelscribe:schema:references-lock',
  title: 'Panelscribe reference lock file',
  description:
    'The file references/references.lock.json. It keeps the data of each cited item. See docs/FORMAT.md.',
  type: 'object',
  required: ['format_version', 'items'],
  properties: {
    format_version: {
      description: 'The version of the lock file format.',
      type: 'integer',
      const: 1,
    },
    items: {
      description: 'The cited items. Each key is a citation key.',
      type: 'object',
      propertyNames: { $ref: '#/$defs/citation_key' },
      additionalProperties: { $ref: '#/$defs/item' },
    },
  },
  additionalProperties: false,
  $defs: {
    citation_key: {
      description:
        'A Pandoc citation key. It starts with a letter, a digit or "_". It can contain punctuation only between two letters or digits.',
      type: 'string',
      pattern: '^[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_]|[:.#$%&+?<>~/-](?=[\\p{L}\\p{N}_]))*$',
    },
    item: {
      description: 'One cited item.',
      type: 'object',
      required: ['uri', 'csl'],
      properties: {
        uri: {
          description: 'The Zotero item URI, or null if the item does not come from Zotero.',
          type: ['string', 'null'],
          pattern: '^[A-Za-z][A-Za-z0-9+.-]*:[^\\s]+$',
        },
        csl: {
          description: 'A copy of the item in CSL-JSON.',
          type: 'object',
          required: ['type'],
          properties: {
            type: {
              description: 'The CSL item type, for example article-journal.',
              type: 'string',
              minLength: 1,
            },
            id: { description: 'The CSL item ID.', type: ['string', 'number'] },
          },
        },
      },
      additionalProperties: false,
    },
  },
};
const schema48 = {
  description:
    'A Pandoc citation key. It starts with a letter, a digit or "_". It can contain punctuation only between two letters or digits.',
  type: 'string',
  pattern: '^[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_]|[:.#$%&+?<>~/-](?=[\\p{L}\\p{N}_]))*$',
};
const schema49 = {
  description: 'One cited item.',
  type: 'object',
  required: ['uri', 'csl'],
  properties: {
    uri: {
      description: 'The Zotero item URI, or null if the item does not come from Zotero.',
      type: ['string', 'null'],
      pattern: '^[A-Za-z][A-Za-z0-9+.-]*:[^\\s]+$',
    },
    csl: {
      description: 'A copy of the item in CSL-JSON.',
      type: 'object',
      required: ['type'],
      properties: {
        type: {
          description: 'The CSL item type, for example article-journal.',
          type: 'string',
          minLength: 1,
        },
        id: { description: 'The CSL item ID.', type: ['string', 'number'] },
      },
    },
  },
  additionalProperties: false,
};
const pattern16 = new RegExp(
  '^[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_]|[:.#$%&+?<>~/-](?=[\\p{L}\\p{N}_]))*$',
  'u',
);
const pattern17 = new RegExp('^[A-Za-z][A-Za-z0-9+.-]*:[^\\s]+$', 'u');

function validate26(
  data,
  { instancePath = '', parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
  /*# sourceURL="urn:panelscribe:schema:references-lock" */ let vErrors = null;
  let errors = 0;
  const evaluated0 = validate26.evaluated;
  if (evaluated0.dynamicProps) {
    evaluated0.props = undefined;
  }
  if (evaluated0.dynamicItems) {
    evaluated0.items = undefined;
  }
  if (data && typeof data == 'object' && !Array.isArray(data)) {
    if (data.format_version === undefined) {
      const err0 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'format_version' },
      };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.items === undefined) {
      const err1 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'items' },
      };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(key0 === 'format_version' || key0 === 'items')) {
        const err2 = {
          instancePath,
          schemaPath: '#/additionalProperties',
          keyword: 'additionalProperties',
          params: { additionalProperty: key0 },
        };
        if (vErrors === null) {
          vErrors = [err2];
        } else {
          vErrors.push(err2);
        }
        errors++;
      }
    }
    if (data.format_version !== undefined) {
      let data0 = data.format_version;
      if (!(typeof data0 == 'number' && !(data0 % 1) && !isNaN(data0) && isFinite(data0))) {
        const err3 = {
          instancePath: instancePath + '/format_version',
          schemaPath: '#/properties/format_version/type',
          keyword: 'type',
          params: { type: 'integer' },
        };
        if (vErrors === null) {
          vErrors = [err3];
        } else {
          vErrors.push(err3);
        }
        errors++;
      }
      if (1 !== data0) {
        const err4 = {
          instancePath: instancePath + '/format_version',
          schemaPath: '#/properties/format_version/const',
          keyword: 'const',
          params: { allowedValue: 1 },
        };
        if (vErrors === null) {
          vErrors = [err4];
        } else {
          vErrors.push(err4);
        }
        errors++;
      }
    }
    if (data.items !== undefined) {
      let data1 = data.items;
      if (data1 && typeof data1 == 'object' && !Array.isArray(data1)) {
        for (const key1 in data1) {
          const _errs6 = errors;
          if (typeof key1 === 'string') {
            if (!pattern16.test(key1)) {
              const err5 = {
                instancePath: instancePath + '/items',
                schemaPath: '#/$defs/citation_key/pattern',
                keyword: 'pattern',
                params: {
                  pattern:
                    '^[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_]|[:.#$%&+?<>~/-](?=[\\p{L}\\p{N}_]))*$',
                },
                propertyName: key1,
              };
              if (vErrors === null) {
                vErrors = [err5];
              } else {
                vErrors.push(err5);
              }
              errors++;
            }
          } else {
            const err6 = {
              instancePath: instancePath + '/items',
              schemaPath: '#/$defs/citation_key/type',
              keyword: 'type',
              params: { type: 'string' },
              propertyName: key1,
            };
            if (vErrors === null) {
              vErrors = [err6];
            } else {
              vErrors.push(err6);
            }
            errors++;
          }
          var valid1 = _errs6 === errors;
          if (!valid1) {
            const err7 = {
              instancePath: instancePath + '/items',
              schemaPath: '#/properties/items/propertyNames',
              keyword: 'propertyNames',
              params: { propertyName: key1 },
            };
            if (vErrors === null) {
              vErrors = [err7];
            } else {
              vErrors.push(err7);
            }
            errors++;
          }
        }
        for (const key2 in data1) {
          let data2 = data1[key2];
          if (data2 && typeof data2 == 'object' && !Array.isArray(data2)) {
            if (data2.uri === undefined) {
              const err8 = {
                instancePath:
                  instancePath + '/items/' + key2.replace(/~/g, '~0').replace(/\//g, '~1'),
                schemaPath: '#/$defs/item/required',
                keyword: 'required',
                params: { missingProperty: 'uri' },
              };
              if (vErrors === null) {
                vErrors = [err8];
              } else {
                vErrors.push(err8);
              }
              errors++;
            }
            if (data2.csl === undefined) {
              const err9 = {
                instancePath:
                  instancePath + '/items/' + key2.replace(/~/g, '~0').replace(/\//g, '~1'),
                schemaPath: '#/$defs/item/required',
                keyword: 'required',
                params: { missingProperty: 'csl' },
              };
              if (vErrors === null) {
                vErrors = [err9];
              } else {
                vErrors.push(err9);
              }
              errors++;
            }
            for (const key3 in data2) {
              if (!(key3 === 'uri' || key3 === 'csl')) {
                const err10 = {
                  instancePath:
                    instancePath + '/items/' + key2.replace(/~/g, '~0').replace(/\//g, '~1'),
                  schemaPath: '#/$defs/item/additionalProperties',
                  keyword: 'additionalProperties',
                  params: { additionalProperty: key3 },
                };
                if (vErrors === null) {
                  vErrors = [err10];
                } else {
                  vErrors.push(err10);
                }
                errors++;
              }
            }
            if (data2.uri !== undefined) {
              let data3 = data2.uri;
              if (typeof data3 !== 'string' && data3 !== null) {
                const err11 = {
                  instancePath:
                    instancePath +
                    '/items/' +
                    key2.replace(/~/g, '~0').replace(/\//g, '~1') +
                    '/uri',
                  schemaPath: '#/$defs/item/properties/uri/type',
                  keyword: 'type',
                  params: { type: schema49.properties.uri.type },
                };
                if (vErrors === null) {
                  vErrors = [err11];
                } else {
                  vErrors.push(err11);
                }
                errors++;
              }
              if (typeof data3 === 'string') {
                if (!pattern17.test(data3)) {
                  const err12 = {
                    instancePath:
                      instancePath +
                      '/items/' +
                      key2.replace(/~/g, '~0').replace(/\//g, '~1') +
                      '/uri',
                    schemaPath: '#/$defs/item/properties/uri/pattern',
                    keyword: 'pattern',
                    params: { pattern: '^[A-Za-z][A-Za-z0-9+.-]*:[^\\s]+$' },
                  };
                  if (vErrors === null) {
                    vErrors = [err12];
                  } else {
                    vErrors.push(err12);
                  }
                  errors++;
                }
              }
            }
            if (data2.csl !== undefined) {
              let data4 = data2.csl;
              if (data4 && typeof data4 == 'object' && !Array.isArray(data4)) {
                if (data4.type === undefined) {
                  const err13 = {
                    instancePath:
                      instancePath +
                      '/items/' +
                      key2.replace(/~/g, '~0').replace(/\//g, '~1') +
                      '/csl',
                    schemaPath: '#/$defs/item/properties/csl/required',
                    keyword: 'required',
                    params: { missingProperty: 'type' },
                  };
                  if (vErrors === null) {
                    vErrors = [err13];
                  } else {
                    vErrors.push(err13);
                  }
                  errors++;
                }
                if (data4.type !== undefined) {
                  let data5 = data4.type;
                  if (typeof data5 === 'string') {
                    if (data5.length < 1) {
                      const err14 = {
                        instancePath:
                          instancePath +
                          '/items/' +
                          key2.replace(/~/g, '~0').replace(/\//g, '~1') +
                          '/csl/type',
                        schemaPath: '#/$defs/item/properties/csl/properties/type/minLength',
                        keyword: 'minLength',
                        params: { limit: 1 },
                      };
                      if (vErrors === null) {
                        vErrors = [err14];
                      } else {
                        vErrors.push(err14);
                      }
                      errors++;
                    }
                  } else {
                    const err15 = {
                      instancePath:
                        instancePath +
                        '/items/' +
                        key2.replace(/~/g, '~0').replace(/\//g, '~1') +
                        '/csl/type',
                      schemaPath: '#/$defs/item/properties/csl/properties/type/type',
                      keyword: 'type',
                      params: { type: 'string' },
                    };
                    if (vErrors === null) {
                      vErrors = [err15];
                    } else {
                      vErrors.push(err15);
                    }
                    errors++;
                  }
                }
                if (data4.id !== undefined) {
                  let data6 = data4.id;
                  if (typeof data6 !== 'string' && !(typeof data6 == 'number' && isFinite(data6))) {
                    const err16 = {
                      instancePath:
                        instancePath +
                        '/items/' +
                        key2.replace(/~/g, '~0').replace(/\//g, '~1') +
                        '/csl/id',
                      schemaPath: '#/$defs/item/properties/csl/properties/id/type',
                      keyword: 'type',
                      params: { type: schema49.properties.csl.properties.id.type },
                    };
                    if (vErrors === null) {
                      vErrors = [err16];
                    } else {
                      vErrors.push(err16);
                    }
                    errors++;
                  }
                }
              } else {
                const err17 = {
                  instancePath:
                    instancePath +
                    '/items/' +
                    key2.replace(/~/g, '~0').replace(/\//g, '~1') +
                    '/csl',
                  schemaPath: '#/$defs/item/properties/csl/type',
                  keyword: 'type',
                  params: { type: 'object' },
                };
                if (vErrors === null) {
                  vErrors = [err17];
                } else {
                  vErrors.push(err17);
                }
                errors++;
              }
            }
          } else {
            const err18 = {
              instancePath:
                instancePath + '/items/' + key2.replace(/~/g, '~0').replace(/\//g, '~1'),
              schemaPath: '#/$defs/item/type',
              keyword: 'type',
              params: { type: 'object' },
            };
            if (vErrors === null) {
              vErrors = [err18];
            } else {
              vErrors.push(err18);
            }
            errors++;
          }
        }
      } else {
        const err19 = {
          instancePath: instancePath + '/items',
          schemaPath: '#/properties/items/type',
          keyword: 'type',
          params: { type: 'object' },
        };
        if (vErrors === null) {
          vErrors = [err19];
        } else {
          vErrors.push(err19);
        }
        errors++;
      }
    }
  } else {
    const err20 = {
      instancePath,
      schemaPath: '#/type',
      keyword: 'type',
      params: { type: 'object' },
    };
    if (vErrors === null) {
      vErrors = [err20];
    } else {
      vErrors.push(err20);
    }
    errors++;
  }
  validate26.errors = vErrors;
  return errors === 0;
}
validate26.evaluated = { props: true, dynamicProps: false, dynamicItems: false };

export const profile = validate27;
const schema50 = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:panelscribe:schema:profile',
  title: 'Panelscribe journal profile (M0 subset)',
  description: 'The file profiles/<id>/profile.yaml. See docs/FORMAT.md.',
  type: 'object',
  required: ['id', 'name'],
  properties: {
    id: { description: 'The profile ID. It is the same as the folder name.', $ref: '#/$defs/id' },
    name: { description: 'The name that the application shows.', type: 'string', minLength: 1 },
    extends: {
      description:
        'The ID of a different profile. This profile starts from the values of that profile.',
      $ref: '#/$defs/id',
    },
    streams: {
      description: 'The label streams for figures and for tables.',
      type: 'object',
      properties: {
        figures: { $ref: '#/$defs/stream_map' },
        tables: { $ref: '#/$defs/stream_map' },
      },
      additionalProperties: false,
    },
    labels: {
      description: 'The labels. Each key is a stream name or a counter name (eq, box, note, vid).',
      type: 'object',
      propertyNames: { $ref: '#/$defs/id' },
      additionalProperties: { $ref: '#/$defs/label' },
    },
    counters: {
      description: 'The numbering rules.',
      type: 'object',
      properties: {
        main_numbering: {
          description: 'How main figures get their numbers: in story order or by first citation.',
          enum: ['story', 'first_citation'],
        },
        supporting_numbering: {
          description:
            'How supporting items get their numbers: by first citation (flat) or by parent order (grouped).',
          enum: ['flat', 'grouped'],
        },
        panel_case: { description: 'The case of panel letters.', enum: ['lower', 'upper'] },
      },
      additionalProperties: false,
    },
    limits: {
      description: 'The limits of the journal. Each value is a maximum.',
      type: 'object',
      properties: {
        main_text_words: {
          description: 'The maximum number of words in the main text.',
          type: 'integer',
          minimum: 0,
        },
        abstract_words: {
          description: 'The maximum number of words in the abstract.',
          type: 'integer',
          minimum: 0,
        },
        title_characters: {
          description: 'The maximum number of characters in the title.',
          type: 'integer',
          minimum: 0,
        },
        display_items: {
          description: 'The maximum number of main figures and main tables together.',
          type: 'integer',
          minimum: 0,
        },
        extended_data_items: {
          description: 'The maximum number of Extended Data items.',
          type: 'integer',
          minimum: 0,
        },
        references: {
          description: 'The maximum number of references.',
          type: 'integer',
          minimum: 0,
        },
        methods_words: {
          description: 'The maximum number of words in the Methods.',
          type: 'integer',
          minimum: 0,
        },
        legend_words: {
          description: 'The maximum number of words in one legend.',
          type: 'integer',
          minimum: 0,
        },
      },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
  $defs: {
    id: {
      description:
        'An ID: lowercase letters a to z, digits and single hyphens. It starts with a letter. Maximum 64 characters. Not a Windows reserved name.',
      type: 'string',
      maxLength: 64,
      pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
      not: {
        enum: [
          'con',
          'prn',
          'aux',
          'nul',
          'com1',
          'com2',
          'com3',
          'com4',
          'com5',
          'com6',
          'com7',
          'com8',
          'com9',
          'lpt1',
          'lpt2',
          'lpt3',
          'lpt4',
          'lpt5',
          'lpt6',
          'lpt7',
          'lpt8',
          'lpt9',
        ],
      },
    },
    label: {
      description: 'The label text of one stream or counter.',
      type: 'object',
      required: ['singular'],
      properties: {
        singular: {
          description: 'The label for one item, for example "Fig.".',
          type: 'string',
          minLength: 1,
        },
        plural: {
          description: 'The label for two or more items, for example "Figs.".',
          type: 'string',
          minLength: 1,
        },
        sentence_start: {
          description: 'The label at the start of a sentence, for example "Figure".',
          type: 'string',
          minLength: 1,
        },
        number_prefix: {
          description: 'Text before the number, for example "S" in "Figure S1".',
          type: 'string',
        },
      },
      additionalProperties: false,
    },
    stream_map: {
      description:
        'The label streams. Each key is a stream name. Each value is the list of kinds in the stream. Each stream has one counter.',
      type: 'object',
      propertyNames: { $ref: '#/$defs/id' },
      additionalProperties: {
        type: 'array',
        minItems: 1,
        items: {
          description: 'The kind of the item.',
          enum: ['main', 'extended', 'supplementary'],
        },
      },
    },
  },
};
const schema51 = {
  description:
    'An ID: lowercase letters a to z, digits and single hyphens. It starts with a letter. Maximum 64 characters. Not a Windows reserved name.',
  type: 'string',
  maxLength: 64,
  pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$',
  not: {
    enum: [
      'con',
      'prn',
      'aux',
      'nul',
      'com1',
      'com2',
      'com3',
      'com4',
      'com5',
      'com6',
      'com7',
      'com8',
      'com9',
      'lpt1',
      'lpt2',
      'lpt3',
      'lpt4',
      'lpt5',
      'lpt6',
      'lpt7',
      'lpt8',
      'lpt9',
    ],
  },
};
const schema56 = {
  description: 'The label text of one stream or counter.',
  type: 'object',
  required: ['singular'],
  properties: {
    singular: {
      description: 'The label for one item, for example "Fig.".',
      type: 'string',
      minLength: 1,
    },
    plural: {
      description: 'The label for two or more items, for example "Figs.".',
      type: 'string',
      minLength: 1,
    },
    sentence_start: {
      description: 'The label at the start of a sentence, for example "Figure".',
      type: 'string',
      minLength: 1,
    },
    number_prefix: {
      description: 'Text before the number, for example "S" in "Figure S1".',
      type: 'string',
    },
  },
  additionalProperties: false,
};
const schema53 = {
  description:
    'The label streams. Each key is a stream name. Each value is the list of kinds in the stream. Each stream has one counter.',
  type: 'object',
  propertyNames: { $ref: '#/$defs/id' },
  additionalProperties: {
    type: 'array',
    minItems: 1,
    items: { description: 'The kind of the item.', enum: ['main', 'extended', 'supplementary'] },
  },
};

function validate28(
  data,
  { instancePath = '', parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
  let vErrors = null;
  let errors = 0;
  const evaluated0 = validate28.evaluated;
  if (evaluated0.dynamicProps) {
    evaluated0.props = undefined;
  }
  if (evaluated0.dynamicItems) {
    evaluated0.items = undefined;
  }
  if (data && typeof data == 'object' && !Array.isArray(data)) {
    for (const key0 in data) {
      const _errs1 = errors;
      const _errs4 = errors;
      const _errs5 = errors;
      if (!(
        key0 === 'con' ||
        key0 === 'prn' ||
        key0 === 'aux' ||
        key0 === 'nul' ||
        key0 === 'com1' ||
        key0 === 'com2' ||
        key0 === 'com3' ||
        key0 === 'com4' ||
        key0 === 'com5' ||
        key0 === 'com6' ||
        key0 === 'com7' ||
        key0 === 'com8' ||
        key0 === 'com9' ||
        key0 === 'lpt1' ||
        key0 === 'lpt2' ||
        key0 === 'lpt3' ||
        key0 === 'lpt4' ||
        key0 === 'lpt5' ||
        key0 === 'lpt6' ||
        key0 === 'lpt7' ||
        key0 === 'lpt8' ||
        key0 === 'lpt9'
      )) {
        const err0 = {};
        if (vErrors === null) {
          vErrors = [err0];
        } else {
          vErrors.push(err0);
        }
        errors++;
      }
      var valid2 = _errs5 === errors;
      if (valid2) {
        const err1 = {
          instancePath,
          schemaPath: '#/$defs/id/not',
          keyword: 'not',
          params: {},
          propertyName: key0,
        };
        if (vErrors === null) {
          vErrors = [err1];
        } else {
          vErrors.push(err1);
        }
        errors++;
      } else {
        errors = _errs4;
        if (vErrors !== null) {
          if (_errs4) {
            vErrors.length = _errs4;
          } else {
            vErrors = null;
          }
        }
      }
      if (typeof key0 === 'string') {
        if (key0.length > 64) {
          const err2 = {
            instancePath,
            schemaPath: '#/$defs/id/maxLength',
            keyword: 'maxLength',
            params: { limit: 64 },
            propertyName: key0,
          };
          if (vErrors === null) {
            vErrors = [err2];
          } else {
            vErrors.push(err2);
          }
          errors++;
        }
        if (!pattern6.test(key0)) {
          const err3 = {
            instancePath,
            schemaPath: '#/$defs/id/pattern',
            keyword: 'pattern',
            params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
            propertyName: key0,
          };
          if (vErrors === null) {
            vErrors = [err3];
          } else {
            vErrors.push(err3);
          }
          errors++;
        }
      } else {
        const err4 = {
          instancePath,
          schemaPath: '#/$defs/id/type',
          keyword: 'type',
          params: { type: 'string' },
          propertyName: key0,
        };
        if (vErrors === null) {
          vErrors = [err4];
        } else {
          vErrors.push(err4);
        }
        errors++;
      }
      var valid0 = _errs1 === errors;
      if (!valid0) {
        const err5 = {
          instancePath,
          schemaPath: '#/propertyNames',
          keyword: 'propertyNames',
          params: { propertyName: key0 },
        };
        if (vErrors === null) {
          vErrors = [err5];
        } else {
          vErrors.push(err5);
        }
        errors++;
      }
    }
    for (const key1 in data) {
      let data0 = data[key1];
      if (Array.isArray(data0)) {
        if (data0.length < 1) {
          const err6 = {
            instancePath: instancePath + '/' + key1.replace(/~/g, '~0').replace(/\//g, '~1'),
            schemaPath: '#/additionalProperties/minItems',
            keyword: 'minItems',
            params: { limit: 1 },
          };
          if (vErrors === null) {
            vErrors = [err6];
          } else {
            vErrors.push(err6);
          }
          errors++;
        }
        const len0 = data0.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data1 = data0[i0];
          if (!(data1 === 'main' || data1 === 'extended' || data1 === 'supplementary')) {
            const err7 = {
              instancePath:
                instancePath + '/' + key1.replace(/~/g, '~0').replace(/\//g, '~1') + '/' + i0,
              schemaPath: '#/additionalProperties/items/enum',
              keyword: 'enum',
              params: { allowedValues: schema53.additionalProperties.items.enum },
            };
            if (vErrors === null) {
              vErrors = [err7];
            } else {
              vErrors.push(err7);
            }
            errors++;
          }
        }
      } else {
        const err8 = {
          instancePath: instancePath + '/' + key1.replace(/~/g, '~0').replace(/\//g, '~1'),
          schemaPath: '#/additionalProperties/type',
          keyword: 'type',
          params: { type: 'array' },
        };
        if (vErrors === null) {
          vErrors = [err8];
        } else {
          vErrors.push(err8);
        }
        errors++;
      }
    }
  } else {
    const err9 = {
      instancePath,
      schemaPath: '#/type',
      keyword: 'type',
      params: { type: 'object' },
    };
    if (vErrors === null) {
      vErrors = [err9];
    } else {
      vErrors.push(err9);
    }
    errors++;
  }
  validate28.errors = vErrors;
  return errors === 0;
}
validate28.evaluated = { props: true, dynamicProps: false, dynamicItems: false };

function validate27(
  data,
  { instancePath = '', parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
  /*# sourceURL="urn:panelscribe:schema:profile" */ let vErrors = null;
  let errors = 0;
  const evaluated0 = validate27.evaluated;
  if (evaluated0.dynamicProps) {
    evaluated0.props = undefined;
  }
  if (evaluated0.dynamicItems) {
    evaluated0.items = undefined;
  }
  if (data && typeof data == 'object' && !Array.isArray(data)) {
    if (data.id === undefined) {
      const err0 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'id' },
      };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.name === undefined) {
      const err1 = {
        instancePath,
        schemaPath: '#/required',
        keyword: 'required',
        params: { missingProperty: 'name' },
      };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(
        key0 === 'id' ||
        key0 === 'name' ||
        key0 === 'extends' ||
        key0 === 'streams' ||
        key0 === 'labels' ||
        key0 === 'counters' ||
        key0 === 'limits'
      )) {
        const err2 = {
          instancePath,
          schemaPath: '#/additionalProperties',
          keyword: 'additionalProperties',
          params: { additionalProperty: key0 },
        };
        if (vErrors === null) {
          vErrors = [err2];
        } else {
          vErrors.push(err2);
        }
        errors++;
      }
    }
    if (data.id !== undefined) {
      let data0 = data.id;
      const _errs5 = errors;
      const _errs6 = errors;
      if (!(
        data0 === 'con' ||
        data0 === 'prn' ||
        data0 === 'aux' ||
        data0 === 'nul' ||
        data0 === 'com1' ||
        data0 === 'com2' ||
        data0 === 'com3' ||
        data0 === 'com4' ||
        data0 === 'com5' ||
        data0 === 'com6' ||
        data0 === 'com7' ||
        data0 === 'com8' ||
        data0 === 'com9' ||
        data0 === 'lpt1' ||
        data0 === 'lpt2' ||
        data0 === 'lpt3' ||
        data0 === 'lpt4' ||
        data0 === 'lpt5' ||
        data0 === 'lpt6' ||
        data0 === 'lpt7' ||
        data0 === 'lpt8' ||
        data0 === 'lpt9'
      )) {
        const err3 = {};
        if (vErrors === null) {
          vErrors = [err3];
        } else {
          vErrors.push(err3);
        }
        errors++;
      }
      var valid2 = _errs6 === errors;
      if (valid2) {
        const err4 = {
          instancePath: instancePath + '/id',
          schemaPath: '#/$defs/id/not',
          keyword: 'not',
          params: {},
        };
        if (vErrors === null) {
          vErrors = [err4];
        } else {
          vErrors.push(err4);
        }
        errors++;
      } else {
        errors = _errs5;
        if (vErrors !== null) {
          if (_errs5) {
            vErrors.length = _errs5;
          } else {
            vErrors = null;
          }
        }
      }
      if (typeof data0 === 'string') {
        if (data0.length > 64) {
          const err5 = {
            instancePath: instancePath + '/id',
            schemaPath: '#/$defs/id/maxLength',
            keyword: 'maxLength',
            params: { limit: 64 },
          };
          if (vErrors === null) {
            vErrors = [err5];
          } else {
            vErrors.push(err5);
          }
          errors++;
        }
        if (!pattern6.test(data0)) {
          const err6 = {
            instancePath: instancePath + '/id',
            schemaPath: '#/$defs/id/pattern',
            keyword: 'pattern',
            params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
          };
          if (vErrors === null) {
            vErrors = [err6];
          } else {
            vErrors.push(err6);
          }
          errors++;
        }
      } else {
        const err7 = {
          instancePath: instancePath + '/id',
          schemaPath: '#/$defs/id/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err7];
        } else {
          vErrors.push(err7);
        }
        errors++;
      }
    }
    if (data.name !== undefined) {
      let data1 = data.name;
      if (typeof data1 === 'string') {
        if (data1.length < 1) {
          const err8 = {
            instancePath: instancePath + '/name',
            schemaPath: '#/properties/name/minLength',
            keyword: 'minLength',
            params: { limit: 1 },
          };
          if (vErrors === null) {
            vErrors = [err8];
          } else {
            vErrors.push(err8);
          }
          errors++;
        }
      } else {
        const err9 = {
          instancePath: instancePath + '/name',
          schemaPath: '#/properties/name/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err9];
        } else {
          vErrors.push(err9);
        }
        errors++;
      }
    }
    if (data.extends !== undefined) {
      let data2 = data.extends;
      const _errs12 = errors;
      const _errs13 = errors;
      if (!(
        data2 === 'con' ||
        data2 === 'prn' ||
        data2 === 'aux' ||
        data2 === 'nul' ||
        data2 === 'com1' ||
        data2 === 'com2' ||
        data2 === 'com3' ||
        data2 === 'com4' ||
        data2 === 'com5' ||
        data2 === 'com6' ||
        data2 === 'com7' ||
        data2 === 'com8' ||
        data2 === 'com9' ||
        data2 === 'lpt1' ||
        data2 === 'lpt2' ||
        data2 === 'lpt3' ||
        data2 === 'lpt4' ||
        data2 === 'lpt5' ||
        data2 === 'lpt6' ||
        data2 === 'lpt7' ||
        data2 === 'lpt8' ||
        data2 === 'lpt9'
      )) {
        const err10 = {};
        if (vErrors === null) {
          vErrors = [err10];
        } else {
          vErrors.push(err10);
        }
        errors++;
      }
      var valid4 = _errs13 === errors;
      if (valid4) {
        const err11 = {
          instancePath: instancePath + '/extends',
          schemaPath: '#/$defs/id/not',
          keyword: 'not',
          params: {},
        };
        if (vErrors === null) {
          vErrors = [err11];
        } else {
          vErrors.push(err11);
        }
        errors++;
      } else {
        errors = _errs12;
        if (vErrors !== null) {
          if (_errs12) {
            vErrors.length = _errs12;
          } else {
            vErrors = null;
          }
        }
      }
      if (typeof data2 === 'string') {
        if (data2.length > 64) {
          const err12 = {
            instancePath: instancePath + '/extends',
            schemaPath: '#/$defs/id/maxLength',
            keyword: 'maxLength',
            params: { limit: 64 },
          };
          if (vErrors === null) {
            vErrors = [err12];
          } else {
            vErrors.push(err12);
          }
          errors++;
        }
        if (!pattern6.test(data2)) {
          const err13 = {
            instancePath: instancePath + '/extends',
            schemaPath: '#/$defs/id/pattern',
            keyword: 'pattern',
            params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
          };
          if (vErrors === null) {
            vErrors = [err13];
          } else {
            vErrors.push(err13);
          }
          errors++;
        }
      } else {
        const err14 = {
          instancePath: instancePath + '/extends',
          schemaPath: '#/$defs/id/type',
          keyword: 'type',
          params: { type: 'string' },
        };
        if (vErrors === null) {
          vErrors = [err14];
        } else {
          vErrors.push(err14);
        }
        errors++;
      }
    }
    if (data.streams !== undefined) {
      let data3 = data.streams;
      if (data3 && typeof data3 == 'object' && !Array.isArray(data3)) {
        for (const key1 in data3) {
          if (!(key1 === 'figures' || key1 === 'tables')) {
            const err15 = {
              instancePath: instancePath + '/streams',
              schemaPath: '#/properties/streams/additionalProperties',
              keyword: 'additionalProperties',
              params: { additionalProperty: key1 },
            };
            if (vErrors === null) {
              vErrors = [err15];
            } else {
              vErrors.push(err15);
            }
            errors++;
          }
        }
        if (data3.figures !== undefined) {
          if (
            !validate28(data3.figures, {
              instancePath: instancePath + '/streams/figures',
              parentData: data3,
              parentDataProperty: 'figures',
              rootData,
              dynamicAnchors,
            })
          ) {
            vErrors = vErrors === null ? validate28.errors : vErrors.concat(validate28.errors);
            errors = vErrors.length;
          }
        }
        if (data3.tables !== undefined) {
          if (
            !validate28(data3.tables, {
              instancePath: instancePath + '/streams/tables',
              parentData: data3,
              parentDataProperty: 'tables',
              rootData,
              dynamicAnchors,
            })
          ) {
            vErrors = vErrors === null ? validate28.errors : vErrors.concat(validate28.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err16 = {
          instancePath: instancePath + '/streams',
          schemaPath: '#/properties/streams/type',
          keyword: 'type',
          params: { type: 'object' },
        };
        if (vErrors === null) {
          vErrors = [err16];
        } else {
          vErrors.push(err16);
        }
        errors++;
      }
    }
    if (data.labels !== undefined) {
      let data6 = data.labels;
      if (data6 && typeof data6 == 'object' && !Array.isArray(data6)) {
        for (const key2 in data6) {
          const _errs21 = errors;
          const _errs24 = errors;
          const _errs25 = errors;
          if (!(
            key2 === 'con' ||
            key2 === 'prn' ||
            key2 === 'aux' ||
            key2 === 'nul' ||
            key2 === 'com1' ||
            key2 === 'com2' ||
            key2 === 'com3' ||
            key2 === 'com4' ||
            key2 === 'com5' ||
            key2 === 'com6' ||
            key2 === 'com7' ||
            key2 === 'com8' ||
            key2 === 'com9' ||
            key2 === 'lpt1' ||
            key2 === 'lpt2' ||
            key2 === 'lpt3' ||
            key2 === 'lpt4' ||
            key2 === 'lpt5' ||
            key2 === 'lpt6' ||
            key2 === 'lpt7' ||
            key2 === 'lpt8' ||
            key2 === 'lpt9'
          )) {
            const err17 = {};
            if (vErrors === null) {
              vErrors = [err17];
            } else {
              vErrors.push(err17);
            }
            errors++;
          }
          var valid8 = _errs25 === errors;
          if (valid8) {
            const err18 = {
              instancePath: instancePath + '/labels',
              schemaPath: '#/$defs/id/not',
              keyword: 'not',
              params: {},
              propertyName: key2,
            };
            if (vErrors === null) {
              vErrors = [err18];
            } else {
              vErrors.push(err18);
            }
            errors++;
          } else {
            errors = _errs24;
            if (vErrors !== null) {
              if (_errs24) {
                vErrors.length = _errs24;
              } else {
                vErrors = null;
              }
            }
          }
          if (typeof key2 === 'string') {
            if (key2.length > 64) {
              const err19 = {
                instancePath: instancePath + '/labels',
                schemaPath: '#/$defs/id/maxLength',
                keyword: 'maxLength',
                params: { limit: 64 },
                propertyName: key2,
              };
              if (vErrors === null) {
                vErrors = [err19];
              } else {
                vErrors.push(err19);
              }
              errors++;
            }
            if (!pattern6.test(key2)) {
              const err20 = {
                instancePath: instancePath + '/labels',
                schemaPath: '#/$defs/id/pattern',
                keyword: 'pattern',
                params: { pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
                propertyName: key2,
              };
              if (vErrors === null) {
                vErrors = [err20];
              } else {
                vErrors.push(err20);
              }
              errors++;
            }
          } else {
            const err21 = {
              instancePath: instancePath + '/labels',
              schemaPath: '#/$defs/id/type',
              keyword: 'type',
              params: { type: 'string' },
              propertyName: key2,
            };
            if (vErrors === null) {
              vErrors = [err21];
            } else {
              vErrors.push(err21);
            }
            errors++;
          }
          var valid6 = _errs21 === errors;
          if (!valid6) {
            const err22 = {
              instancePath: instancePath + '/labels',
              schemaPath: '#/properties/labels/propertyNames',
              keyword: 'propertyNames',
              params: { propertyName: key2 },
            };
            if (vErrors === null) {
              vErrors = [err22];
            } else {
              vErrors.push(err22);
            }
            errors++;
          }
        }
        for (const key3 in data6) {
          let data7 = data6[key3];
          if (data7 && typeof data7 == 'object' && !Array.isArray(data7)) {
            if (data7.singular === undefined) {
              const err23 = {
                instancePath:
                  instancePath + '/labels/' + key3.replace(/~/g, '~0').replace(/\//g, '~1'),
                schemaPath: '#/$defs/label/required',
                keyword: 'required',
                params: { missingProperty: 'singular' },
              };
              if (vErrors === null) {
                vErrors = [err23];
              } else {
                vErrors.push(err23);
              }
              errors++;
            }
            for (const key4 in data7) {
              if (!(
                key4 === 'singular' ||
                key4 === 'plural' ||
                key4 === 'sentence_start' ||
                key4 === 'number_prefix'
              )) {
                const err24 = {
                  instancePath:
                    instancePath + '/labels/' + key3.replace(/~/g, '~0').replace(/\//g, '~1'),
                  schemaPath: '#/$defs/label/additionalProperties',
                  keyword: 'additionalProperties',
                  params: { additionalProperty: key4 },
                };
                if (vErrors === null) {
                  vErrors = [err24];
                } else {
                  vErrors.push(err24);
                }
                errors++;
              }
            }
            if (data7.singular !== undefined) {
              let data8 = data7.singular;
              if (typeof data8 === 'string') {
                if (data8.length < 1) {
                  const err25 = {
                    instancePath:
                      instancePath +
                      '/labels/' +
                      key3.replace(/~/g, '~0').replace(/\//g, '~1') +
                      '/singular',
                    schemaPath: '#/$defs/label/properties/singular/minLength',
                    keyword: 'minLength',
                    params: { limit: 1 },
                  };
                  if (vErrors === null) {
                    vErrors = [err25];
                  } else {
                    vErrors.push(err25);
                  }
                  errors++;
                }
              } else {
                const err26 = {
                  instancePath:
                    instancePath +
                    '/labels/' +
                    key3.replace(/~/g, '~0').replace(/\//g, '~1') +
                    '/singular',
                  schemaPath: '#/$defs/label/properties/singular/type',
                  keyword: 'type',
                  params: { type: 'string' },
                };
                if (vErrors === null) {
                  vErrors = [err26];
                } else {
                  vErrors.push(err26);
                }
                errors++;
              }
            }
            if (data7.plural !== undefined) {
              let data9 = data7.plural;
              if (typeof data9 === 'string') {
                if (data9.length < 1) {
                  const err27 = {
                    instancePath:
                      instancePath +
                      '/labels/' +
                      key3.replace(/~/g, '~0').replace(/\//g, '~1') +
                      '/plural',
                    schemaPath: '#/$defs/label/properties/plural/minLength',
                    keyword: 'minLength',
                    params: { limit: 1 },
                  };
                  if (vErrors === null) {
                    vErrors = [err27];
                  } else {
                    vErrors.push(err27);
                  }
                  errors++;
                }
              } else {
                const err28 = {
                  instancePath:
                    instancePath +
                    '/labels/' +
                    key3.replace(/~/g, '~0').replace(/\//g, '~1') +
                    '/plural',
                  schemaPath: '#/$defs/label/properties/plural/type',
                  keyword: 'type',
                  params: { type: 'string' },
                };
                if (vErrors === null) {
                  vErrors = [err28];
                } else {
                  vErrors.push(err28);
                }
                errors++;
              }
            }
            if (data7.sentence_start !== undefined) {
              let data10 = data7.sentence_start;
              if (typeof data10 === 'string') {
                if (data10.length < 1) {
                  const err29 = {
                    instancePath:
                      instancePath +
                      '/labels/' +
                      key3.replace(/~/g, '~0').replace(/\//g, '~1') +
                      '/sentence_start',
                    schemaPath: '#/$defs/label/properties/sentence_start/minLength',
                    keyword: 'minLength',
                    params: { limit: 1 },
                  };
                  if (vErrors === null) {
                    vErrors = [err29];
                  } else {
                    vErrors.push(err29);
                  }
                  errors++;
                }
              } else {
                const err30 = {
                  instancePath:
                    instancePath +
                    '/labels/' +
                    key3.replace(/~/g, '~0').replace(/\//g, '~1') +
                    '/sentence_start',
                  schemaPath: '#/$defs/label/properties/sentence_start/type',
                  keyword: 'type',
                  params: { type: 'string' },
                };
                if (vErrors === null) {
                  vErrors = [err30];
                } else {
                  vErrors.push(err30);
                }
                errors++;
              }
            }
            if (data7.number_prefix !== undefined) {
              if (typeof data7.number_prefix !== 'string') {
                const err31 = {
                  instancePath:
                    instancePath +
                    '/labels/' +
                    key3.replace(/~/g, '~0').replace(/\//g, '~1') +
                    '/number_prefix',
                  schemaPath: '#/$defs/label/properties/number_prefix/type',
                  keyword: 'type',
                  params: { type: 'string' },
                };
                if (vErrors === null) {
                  vErrors = [err31];
                } else {
                  vErrors.push(err31);
                }
                errors++;
              }
            }
          } else {
            const err32 = {
              instancePath:
                instancePath + '/labels/' + key3.replace(/~/g, '~0').replace(/\//g, '~1'),
              schemaPath: '#/$defs/label/type',
              keyword: 'type',
              params: { type: 'object' },
            };
            if (vErrors === null) {
              vErrors = [err32];
            } else {
              vErrors.push(err32);
            }
            errors++;
          }
        }
      } else {
        const err33 = {
          instancePath: instancePath + '/labels',
          schemaPath: '#/properties/labels/type',
          keyword: 'type',
          params: { type: 'object' },
        };
        if (vErrors === null) {
          vErrors = [err33];
        } else {
          vErrors.push(err33);
        }
        errors++;
      }
    }
    if (data.counters !== undefined) {
      let data12 = data.counters;
      if (data12 && typeof data12 == 'object' && !Array.isArray(data12)) {
        for (const key5 in data12) {
          if (!(
            key5 === 'main_numbering' ||
            key5 === 'supporting_numbering' ||
            key5 === 'panel_case'
          )) {
            const err34 = {
              instancePath: instancePath + '/counters',
              schemaPath: '#/properties/counters/additionalProperties',
              keyword: 'additionalProperties',
              params: { additionalProperty: key5 },
            };
            if (vErrors === null) {
              vErrors = [err34];
            } else {
              vErrors.push(err34);
            }
            errors++;
          }
        }
        if (data12.main_numbering !== undefined) {
          let data13 = data12.main_numbering;
          if (!(data13 === 'story' || data13 === 'first_citation')) {
            const err35 = {
              instancePath: instancePath + '/counters/main_numbering',
              schemaPath: '#/properties/counters/properties/main_numbering/enum',
              keyword: 'enum',
              params: {
                allowedValues: schema50.properties.counters.properties.main_numbering.enum,
              },
            };
            if (vErrors === null) {
              vErrors = [err35];
            } else {
              vErrors.push(err35);
            }
            errors++;
          }
        }
        if (data12.supporting_numbering !== undefined) {
          let data14 = data12.supporting_numbering;
          if (!(data14 === 'flat' || data14 === 'grouped')) {
            const err36 = {
              instancePath: instancePath + '/counters/supporting_numbering',
              schemaPath: '#/properties/counters/properties/supporting_numbering/enum',
              keyword: 'enum',
              params: {
                allowedValues: schema50.properties.counters.properties.supporting_numbering.enum,
              },
            };
            if (vErrors === null) {
              vErrors = [err36];
            } else {
              vErrors.push(err36);
            }
            errors++;
          }
        }
        if (data12.panel_case !== undefined) {
          let data15 = data12.panel_case;
          if (!(data15 === 'lower' || data15 === 'upper')) {
            const err37 = {
              instancePath: instancePath + '/counters/panel_case',
              schemaPath: '#/properties/counters/properties/panel_case/enum',
              keyword: 'enum',
              params: { allowedValues: schema50.properties.counters.properties.panel_case.enum },
            };
            if (vErrors === null) {
              vErrors = [err37];
            } else {
              vErrors.push(err37);
            }
            errors++;
          }
        }
      } else {
        const err38 = {
          instancePath: instancePath + '/counters',
          schemaPath: '#/properties/counters/type',
          keyword: 'type',
          params: { type: 'object' },
        };
        if (vErrors === null) {
          vErrors = [err38];
        } else {
          vErrors.push(err38);
        }
        errors++;
      }
    }
    if (data.limits !== undefined) {
      let data16 = data.limits;
      if (data16 && typeof data16 == 'object' && !Array.isArray(data16)) {
        for (const key6 in data16) {
          if (!(
            key6 === 'main_text_words' ||
            key6 === 'abstract_words' ||
            key6 === 'title_characters' ||
            key6 === 'display_items' ||
            key6 === 'extended_data_items' ||
            key6 === 'references' ||
            key6 === 'methods_words' ||
            key6 === 'legend_words'
          )) {
            const err39 = {
              instancePath: instancePath + '/limits',
              schemaPath: '#/properties/limits/additionalProperties',
              keyword: 'additionalProperties',
              params: { additionalProperty: key6 },
            };
            if (vErrors === null) {
              vErrors = [err39];
            } else {
              vErrors.push(err39);
            }
            errors++;
          }
        }
        if (data16.main_text_words !== undefined) {
          let data17 = data16.main_text_words;
          if (!(typeof data17 == 'number' && !(data17 % 1) && !isNaN(data17) && isFinite(data17))) {
            const err40 = {
              instancePath: instancePath + '/limits/main_text_words',
              schemaPath: '#/properties/limits/properties/main_text_words/type',
              keyword: 'type',
              params: { type: 'integer' },
            };
            if (vErrors === null) {
              vErrors = [err40];
            } else {
              vErrors.push(err40);
            }
            errors++;
          }
          if (typeof data17 == 'number' && isFinite(data17)) {
            if (data17 < 0 || isNaN(data17)) {
              const err41 = {
                instancePath: instancePath + '/limits/main_text_words',
                schemaPath: '#/properties/limits/properties/main_text_words/minimum',
                keyword: 'minimum',
                params: { comparison: '>=', limit: 0 },
              };
              if (vErrors === null) {
                vErrors = [err41];
              } else {
                vErrors.push(err41);
              }
              errors++;
            }
          }
        }
        if (data16.abstract_words !== undefined) {
          let data18 = data16.abstract_words;
          if (!(typeof data18 == 'number' && !(data18 % 1) && !isNaN(data18) && isFinite(data18))) {
            const err42 = {
              instancePath: instancePath + '/limits/abstract_words',
              schemaPath: '#/properties/limits/properties/abstract_words/type',
              keyword: 'type',
              params: { type: 'integer' },
            };
            if (vErrors === null) {
              vErrors = [err42];
            } else {
              vErrors.push(err42);
            }
            errors++;
          }
          if (typeof data18 == 'number' && isFinite(data18)) {
            if (data18 < 0 || isNaN(data18)) {
              const err43 = {
                instancePath: instancePath + '/limits/abstract_words',
                schemaPath: '#/properties/limits/properties/abstract_words/minimum',
                keyword: 'minimum',
                params: { comparison: '>=', limit: 0 },
              };
              if (vErrors === null) {
                vErrors = [err43];
              } else {
                vErrors.push(err43);
              }
              errors++;
            }
          }
        }
        if (data16.title_characters !== undefined) {
          let data19 = data16.title_characters;
          if (!(typeof data19 == 'number' && !(data19 % 1) && !isNaN(data19) && isFinite(data19))) {
            const err44 = {
              instancePath: instancePath + '/limits/title_characters',
              schemaPath: '#/properties/limits/properties/title_characters/type',
              keyword: 'type',
              params: { type: 'integer' },
            };
            if (vErrors === null) {
              vErrors = [err44];
            } else {
              vErrors.push(err44);
            }
            errors++;
          }
          if (typeof data19 == 'number' && isFinite(data19)) {
            if (data19 < 0 || isNaN(data19)) {
              const err45 = {
                instancePath: instancePath + '/limits/title_characters',
                schemaPath: '#/properties/limits/properties/title_characters/minimum',
                keyword: 'minimum',
                params: { comparison: '>=', limit: 0 },
              };
              if (vErrors === null) {
                vErrors = [err45];
              } else {
                vErrors.push(err45);
              }
              errors++;
            }
          }
        }
        if (data16.display_items !== undefined) {
          let data20 = data16.display_items;
          if (!(typeof data20 == 'number' && !(data20 % 1) && !isNaN(data20) && isFinite(data20))) {
            const err46 = {
              instancePath: instancePath + '/limits/display_items',
              schemaPath: '#/properties/limits/properties/display_items/type',
              keyword: 'type',
              params: { type: 'integer' },
            };
            if (vErrors === null) {
              vErrors = [err46];
            } else {
              vErrors.push(err46);
            }
            errors++;
          }
          if (typeof data20 == 'number' && isFinite(data20)) {
            if (data20 < 0 || isNaN(data20)) {
              const err47 = {
                instancePath: instancePath + '/limits/display_items',
                schemaPath: '#/properties/limits/properties/display_items/minimum',
                keyword: 'minimum',
                params: { comparison: '>=', limit: 0 },
              };
              if (vErrors === null) {
                vErrors = [err47];
              } else {
                vErrors.push(err47);
              }
              errors++;
            }
          }
        }
        if (data16.extended_data_items !== undefined) {
          let data21 = data16.extended_data_items;
          if (!(typeof data21 == 'number' && !(data21 % 1) && !isNaN(data21) && isFinite(data21))) {
            const err48 = {
              instancePath: instancePath + '/limits/extended_data_items',
              schemaPath: '#/properties/limits/properties/extended_data_items/type',
              keyword: 'type',
              params: { type: 'integer' },
            };
            if (vErrors === null) {
              vErrors = [err48];
            } else {
              vErrors.push(err48);
            }
            errors++;
          }
          if (typeof data21 == 'number' && isFinite(data21)) {
            if (data21 < 0 || isNaN(data21)) {
              const err49 = {
                instancePath: instancePath + '/limits/extended_data_items',
                schemaPath: '#/properties/limits/properties/extended_data_items/minimum',
                keyword: 'minimum',
                params: { comparison: '>=', limit: 0 },
              };
              if (vErrors === null) {
                vErrors = [err49];
              } else {
                vErrors.push(err49);
              }
              errors++;
            }
          }
        }
        if (data16.references !== undefined) {
          let data22 = data16.references;
          if (!(typeof data22 == 'number' && !(data22 % 1) && !isNaN(data22) && isFinite(data22))) {
            const err50 = {
              instancePath: instancePath + '/limits/references',
              schemaPath: '#/properties/limits/properties/references/type',
              keyword: 'type',
              params: { type: 'integer' },
            };
            if (vErrors === null) {
              vErrors = [err50];
            } else {
              vErrors.push(err50);
            }
            errors++;
          }
          if (typeof data22 == 'number' && isFinite(data22)) {
            if (data22 < 0 || isNaN(data22)) {
              const err51 = {
                instancePath: instancePath + '/limits/references',
                schemaPath: '#/properties/limits/properties/references/minimum',
                keyword: 'minimum',
                params: { comparison: '>=', limit: 0 },
              };
              if (vErrors === null) {
                vErrors = [err51];
              } else {
                vErrors.push(err51);
              }
              errors++;
            }
          }
        }
        if (data16.methods_words !== undefined) {
          let data23 = data16.methods_words;
          if (!(typeof data23 == 'number' && !(data23 % 1) && !isNaN(data23) && isFinite(data23))) {
            const err52 = {
              instancePath: instancePath + '/limits/methods_words',
              schemaPath: '#/properties/limits/properties/methods_words/type',
              keyword: 'type',
              params: { type: 'integer' },
            };
            if (vErrors === null) {
              vErrors = [err52];
            } else {
              vErrors.push(err52);
            }
            errors++;
          }
          if (typeof data23 == 'number' && isFinite(data23)) {
            if (data23 < 0 || isNaN(data23)) {
              const err53 = {
                instancePath: instancePath + '/limits/methods_words',
                schemaPath: '#/properties/limits/properties/methods_words/minimum',
                keyword: 'minimum',
                params: { comparison: '>=', limit: 0 },
              };
              if (vErrors === null) {
                vErrors = [err53];
              } else {
                vErrors.push(err53);
              }
              errors++;
            }
          }
        }
        if (data16.legend_words !== undefined) {
          let data24 = data16.legend_words;
          if (!(typeof data24 == 'number' && !(data24 % 1) && !isNaN(data24) && isFinite(data24))) {
            const err54 = {
              instancePath: instancePath + '/limits/legend_words',
              schemaPath: '#/properties/limits/properties/legend_words/type',
              keyword: 'type',
              params: { type: 'integer' },
            };
            if (vErrors === null) {
              vErrors = [err54];
            } else {
              vErrors.push(err54);
            }
            errors++;
          }
          if (typeof data24 == 'number' && isFinite(data24)) {
            if (data24 < 0 || isNaN(data24)) {
              const err55 = {
                instancePath: instancePath + '/limits/legend_words',
                schemaPath: '#/properties/limits/properties/legend_words/minimum',
                keyword: 'minimum',
                params: { comparison: '>=', limit: 0 },
              };
              if (vErrors === null) {
                vErrors = [err55];
              } else {
                vErrors.push(err55);
              }
              errors++;
            }
          }
        }
      } else {
        const err56 = {
          instancePath: instancePath + '/limits',
          schemaPath: '#/properties/limits/type',
          keyword: 'type',
          params: { type: 'object' },
        };
        if (vErrors === null) {
          vErrors = [err56];
        } else {
          vErrors.push(err56);
        }
        errors++;
      }
    }
  } else {
    const err57 = {
      instancePath,
      schemaPath: '#/type',
      keyword: 'type',
      params: { type: 'object' },
    };
    if (vErrors === null) {
      vErrors = [err57];
    } else {
      vErrors.push(err57);
    }
    errors++;
  }
  validate27.errors = vErrors;
  return errors === 0;
}
validate27.evaluated = { props: true, dynamicProps: false, dynamicItems: false };
