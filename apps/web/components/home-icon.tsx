'use client';

import { Icon } from '@iconify/react';

// Use local icon data to preserve the Figma artwork and avoid runtime network requests.
const icons = {
  telegram: {
    width: 24,
    height: 24,
    body: '<path fill="currentColor" d="M22.44 2.7 1.31 10.85c-1.44.58-1.43 1.38-.26 1.74l5.42 1.69L19.03 6.36c.59-.36 1.13-.17.69.22l-10.18 9.2-.37 5.56c.54 0 .77-.24 1.07-.53l2.61-2.54 5.44 4.02c1 .55 1.72.27 1.97-.93l3.57-16.82c.37-1.47-.56-2.1-1.39-1.84Z"/>',
  },
  instagram: {
    width: 24,
    height: 24,
    body: '<rect x="2" y="2" width="20" height="20" rx="5" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="17.8" cy="6.2" r="1.3" fill="currentColor"/>',
  },
  "home": {
    "width": 24,
    "height": 24,
    "body": "<path d=\"M3.00017 13.0005H4.00017V20.0005C4.00017 21.1005 4.90017 22.0005 6.00017 22.0005H18.0002C19.1002 22.0005 20.0002 21.1005 20.0002 20.0005V13.0005H21.0002C21.4002 13.0005 21.7702 12.7605 21.9202 12.3805C22.0802 12.0105 21.9902 11.5805 21.7002 11.2905L12.7102 2.29049C12.6177 2.19779 12.5078 2.12424 12.3868 2.07406C12.2658 2.02388 12.1361 1.99805 12.0052 1.99805C11.8742 1.99805 11.7445 2.02388 11.6235 2.07406C11.5026 2.12424 11.3927 2.19779 11.3002 2.29049L2.29017 11.2905C2.00017 11.5805 1.92017 12.0105 2.07017 12.3805C2.22017 12.7505 2.59017 13.0005 2.99017 13.0005H3.00017ZM9.00017 15.0005C9.00017 14.4505 9.45017 14.0005 10.0002 14.0005H14.0002C14.5502 14.0005 15.0002 14.4505 15.0002 15.0005V20.0005H9.00017V15.0005Z\" fill=\"#5915BA\"/>"
  },
  "movie": {
    "width": 24,
    "height": 23,
    "body": "<path d=\"M12 22C17.523 22 22 17.523 22 12C22 6.477 17.523 2 12 2C6.477 2 2 6.477 2 12C2 17.523 6.477 22 12 22Z\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke=\"#939393\"/>\n<path d=\"M12 9C12.3978 9 12.7794 8.84196 13.0607 8.56066C13.342 8.27936 13.5 7.89782 13.5 7.5C13.5 7.10218 13.342 6.72064 13.0607 6.43934C12.7794 6.15804 12.3978 6 12 6C11.6022 6 11.2206 6.15804 10.9393 6.43934C10.658 6.72064 10.5 7.10218 10.5 7.5C10.5 7.89782 10.658 8.27936 10.9393 8.56066C11.2206 8.84196 11.6022 9 12 9ZM12 18C12.3978 18 12.7794 17.842 13.0607 17.5607C13.342 17.2794 13.5 16.8978 13.5 16.5C13.5 16.1022 13.342 15.7206 13.0607 15.4393C12.7794 15.158 12.3978 15 12 15C11.6022 15 11.2206 15.158 10.9393 15.4393C10.658 15.7206 10.5 16.1022 10.5 16.5C10.5 16.8978 10.658 17.2794 10.9393 17.5607C11.2206 17.842 11.6022 18 12 18ZM7.5 13.5C7.89782 13.5 8.27936 13.342 8.56066 13.0607C8.84196 12.7794 9 12.3978 9 12C9 11.6022 8.84196 11.2206 8.56066 10.9393C8.27936 10.658 7.89782 10.5 7.5 10.5C7.10218 10.5 6.72064 10.658 6.43934 10.9393C6.15804 11.2206 6 11.6022 6 12C6 12.3978 6.15804 12.7794 6.43934 13.0607C6.72064 13.342 7.10218 13.5 7.5 13.5ZM16.5 13.5C16.8978 13.5 17.2794 13.342 17.5607 13.0607C17.842 12.7794 18 12.3978 18 12C18 11.6022 17.842 11.2206 17.5607 10.9393C17.2794 10.658 16.8978 10.5 16.5 10.5C16.1022 10.5 15.7206 10.658 15.4393 10.9393C15.158 11.2206 15 11.6022 15 12C15 12.3978 15.158 12.7794 15.4393 13.0607C15.7206 13.342 16.1022 13.5 16.5 13.5Z\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke=\"#939393\"/>\n<path d=\"M12 22H22\" stroke-width=\"2\" stroke-linecap=\"round\" stroke=\"#939393\"/>"
  },
  "series": {
    "width": 24,
    "height": 23,
    "body": "<path d=\"M10.5 6H13C13.7956 6 14.5587 6.31607 15.1213 6.87868C15.6839 7.44129 16 8.20435 16 9V15C16 15.7956 15.6839 16.5587 15.1213 17.1213C14.5587 17.6839 13.7956 18 13 18H5C4.20435 18 3.44129 17.6839 2.87868 17.1213C2.31607 16.5587 2 15.7956 2 15V9C2 8.20435 2.31607 7.44129 2.87868 6.87868C3.44129 6.31607 4.20435 6 5 6H7.5\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke=\"#939393\"/>\n<path d=\"M19 10L22 7V17L19 14V10Z\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke=\"#939393\"/>\n<path d=\"M6 9V15\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke=\"#939393\"/>\n<path d=\"M9 9V15\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke=\"#939393\"/>\n<path d=\"M12 9V15\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke=\"#939393\"/>"
  },
  "sparkles": {
    "width": 24,
    "height": 24,
    "body": "<path d=\"m9 4 1.4 4.6L15 10l-4.6 1.4L9 16l-1.4-4.6L3 10l4.6-1.4L9 4ZM18.5 2l.8 2.7L22 5.5l-2.7.8-.8 2.7-.8-2.7-2.7-.8 2.7-.8.8-2.7ZM18 13l.9 3.1L22 17l-3.1.9L18 21l-.9-3.1L14 17l3.1-.9L18 13Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>"
  },
  "search": {
    "width": 24,
    "height": 24,
    "body": "<path fill=\"none\" d=\"M21 21L16.514 16.506M19 10.5C19 12.7543 18.1045 14.9163 16.5104 16.5104C14.9163 18.1045 12.7543 19 10.5 19C8.24566 19 6.08365 18.1045 4.48959 16.5104C2.89553 14.9163 2 12.7543 2 10.5C2 8.24566 2.89553 6.08365 4.48959 4.48959C6.08365 2.89553 8.24566 2 10.5 2C12.7543 2 14.9163 2.89553 16.5104 4.48959C18.1045 6.08365 19 8.24566 19 10.5Z\" stroke-width=\"2\" stroke-linecap=\"round\" stroke=\"#E6E6E6\"/>"
  },
  "profile": {
    "width": 24,
    "height": 24,
    "body": "<path fill=\"none\" d=\"M16.875 9C16.875 11.6924 14.6924 13.875 12 13.875C9.30761 13.875 7.125 11.6924 7.125 9C7.125 6.30761 9.30761 4.125 12 4.125C14.6924 4.125 16.875 6.30761 16.875 9Z\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke=\"white\"/>\n<path fill=\"none\" d=\"M4.125 21.375C4.125 17.625 7.125 13.875 12 13.875C16.875 13.875 19.875 17.625 19.875 21.375\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke=\"white\"/>"
  },
  "chevronLeft": {
    "width": 24,
    "height": 24,
    "body": "<path d=\"m15 18-6-6 6-6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>"
  },
  "chevronRight": {
    "width": 24,
    "height": 24,
    "body": "<path d=\"m9 18 6-6-6-6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>"
  },
  "calendar": {
    "width": 24,
    "height": 24,
    "body": "<path d=\"M6.25 5.25H17.75C19.1307 5.25 20.25 6.36929 20.25 7.75V17.75C20.25 19.1307 19.1307 20.25 17.75 20.25H6.25C4.86929 20.25 3.75 19.1307 3.75 17.75V7.75C3.75 6.36929 4.86929 5.25 6.25 5.25ZM3.75 10H20.25M8 2.75V7.25M16 2.75V7.25\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>"
  }
};

export function HomeIcon({ name }: { name: keyof typeof icons }) {
  const icon = icons[name];
  return <Icon icon={icon} width={icon.width} height={icon.height}
    mode={name === 'calendar' ? 'mask' : undefined}
    aria-hidden="true" className={name === 'calendar' ? 'shrink-0 text-white' : 'shrink-0'} />;
}
